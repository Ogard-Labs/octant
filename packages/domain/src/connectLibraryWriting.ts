// What a computer adds to its own row of an artifact library: when a key file
// is due, whom it gives its keys to, what it says of rows that stopped, and
// where it ends the row of one that it takes off. Making keys, sealing and
// signing happen on the computer; docs/design/connect-artifact-library.md
// owns the rules.

import {
  CONNECT_LIBRARY_MOST,
  type ConnectLibraryFilePoint,
  type ConnectLibraryKeyFile,
} from "@octant/contracts/connect-library";
import {
  libraryEndAt,
  libraryExtentOf,
  libraryReadingOf,
  libraryStretchesOf,
  type LibraryAcceptance,
  type LibraryExtent,
  type LibraryFile,
  type LibraryRow,
  type LibraryRowStanding,
  type LibraryStretch,
} from "./connectLibraryRows";
import type { LibraryCode, LibraryHeld, LibraryStanding } from "./connectLibraryStanding";

/** A row stands in a key file once for each file of it that an end or a reading names. */
interface LibraryStop extends LibraryStretch {
  readonly row: string;
  readonly kind: "end" | "reading";
}

export interface LibraryKeyFilePlan {
  /** A new one when somebody who may have the old one may read no more. */
  readonly lockKey: "new" | "same";
  /** Before anything else is sent, or within the hour, so that several keys go together. */
  readonly when: "now" | "soon";
  /** The lock keys that it hands on, by what each is shown by, beside its own new one. */
  readonly ring: ReadonlyArray<string>;
  readonly receivers: ReadonlyArray<{
    readonly entry: string;
    readonly statement: number;
    readonly receivingKey: string;
  }>;
  readonly knows: ReadonlyArray<string>;
  readonly stopped: ReadonlyArray<LibraryStop>;
  readonly tookOff: ConnectLibraryKeyFile["tookOff"];
  readonly codes: ReadonlyArray<LibraryCode>;
  readonly codesGone: ConnectLibraryKeyFile["codesGone"];
}

// Each thing that a key file says has a most, and a stolen computer that is
// still in can make up as much as it likes. So there is an order to what is
// left out: this computer's own goes in first, and what comes from a computer
// that another took off goes in last. Between those, the first of every
// computer comes before the second of any, so one that has very many crowds out
// only itself. Then the one that was let in first comes first, since whomever a
// stolen computer lets in comes after those that were there.

const OWN = 0;
/** Ends that this computer set, which nobody else can say. */
const ENDED = 1;
const OTHERS = 2;
const TAKEN_OFF = 3;
const UNKNOWN = 4;
type Rank = readonly [group: number, turn: number, place: number, name: string];

/** Where each row that is held comes in that order. */
function ranksOf(held: LibraryHeld): ReadonlyMap<string, Rank> {
  const accepted = new Map([...held.earlier, held.list].flatMap(({ computers }) => [...computers]));
  const places = new Map([...accepted.keys()].map((entry, at) => [entry, at]));
  const own = accepted.get(held.own)?.member;
  const turns = new Map<string, number>();
  const ranks = new Map<string, Rank>();
  for (const { entry, member, row } of [...held.rows].sort(byStatement)) {
    const off = accepted.get(entry)?.off;
    const isTakenOff = off !== undefined && off.by !== entry;
    const group = member === own ? OWN : isTakenOff ? TAKEN_OFF : OTHERS;
    const turn = turns.get(entry) ?? 0;
    turns.set(entry, turn + 1);
    ranks.set(row, [group, turn, places.get(entry) ?? places.size, row]);
  }
  return ranks;
}

const byStatement = (one: LibraryRow, other: LibraryRow): number =>
  one.statement - other.statement || (one.row < other.row ? -1 : 1);

const LAST: Rank = [UNKNOWN, 0, 0, ""];

const byRank = (one: Rank, other: Rank): number =>
  one[0] - other[0] || one[1] - other[1] || one[2] - other[2] || (one[3] < other[3] ? -1 : 1);

/** The first so many of them by rank. */
function most<T>(all: ReadonlyArray<T>, limit: number, rankOf: (one: T) => Rank): ReadonlyArray<T> {
  if (all.length <= limit) return all;
  return all
    .map((one) => ({ one, rank: rankOf(one) }))
    .sort((one, other) => byRank(one.rank, other.rank))
    .slice(0, limit)
    .map(({ one }) => one);
}

/**
 * Every lock key that a row here was ever locked with. A key that no row names
 * is none to keep. The key file that began one may be lost, and what was locked
 * with it still be there.
 */
export function libraryLockKeysNamed(
  rows: ReadonlyArray<Pick<LibraryRow, "files" | "locks">>,
): ReadonlySet<string> {
  const named = new Set<string>();
  for (const { files, locks } of rows) {
    for (const { holds } of files.values())
      if (holds.kind === "keys") named.add(holds.keys.lockKey);
    for (const key of locks ?? []) named.add(key);
  }
  return named;
}

/** Which of the keys that this computer has it hands on, with room for a new one. */
function ringOf(
  held: LibraryHeld,
  ranks: ReadonlyMap<string, Rank>,
  lockKeys: ReadonlySet<string>,
): ReadonlyArray<string> {
  const found = new Map<string, Rank>();
  for (const each of held.rows) {
    const [group, turn, place, name] = ranks.get(each.row) ?? LAST;
    const named = libraryLockKeysNamed([each]);
    for (const [at, key] of [...named].entries()) {
      const rank: Rank = [group, turn + at, place, name];
      const had = found.get(key);
      const isFirst =
        had === undefined || rank[0] < had[0] || (rank[0] === had[0] && rank[1] < had[1]);
      if (lockKeys.has(key) && isFirst) found.set(key, rank);
    }
  }
  return [...most([...found], CONNECT_LIBRARY_MOST.lockKeys - 1, ([, rank]) => rank)]
    .map(([key]) => key)
    .sort();
}

/**
 * Where each recovery code comes in that order, by the computer that it was
 * made on. Those that stand are counted by themselves, and so are those that
 * are gone, so that one who made many before loses none for it.
 */
function codeRanksOf(
  held: LibraryHeld,
  ranks: ReadonlyMap<string, Rank>,
  codesGone: ReadonlyMap<string, unknown>,
): ReadonlyMap<string, Rank> {
  const found = new Map<string, Rank>();
  const turns = new Map<string, number>();
  for (const { files, member, row } of [...held.rows].sort(byStatement)) {
    const [group, , place, name] = ranks.get(row) ?? LAST;
    for (const { holds, number } of files.values()) {
      if (holds.kind !== "keys" || holds.code === undefined || found.has(holds.code)) continue;
      const isHere = holds.keys.codes.some(
        ({ made, signs }) => signs === holds.code && made.row === row && made.number === number,
      );
      if (!isHere) continue;
      const by = `${codesGone.has(holds.code) ? "gone" : "stands"} ${member}`;
      const turn = turns.get(by) ?? 0;
      turns.set(by, turn + 1);
      found.set(holds.code, [group, turn, place, name]);
    }
  }
  return found;
}

/** The key files that count in one computer's rows by one acceptance, first to last. */
function keyFilesOf(
  held: LibraryHeld,
  standing: LibraryStanding,
  entry: string,
): ReadonlyArray<{ readonly file: LibraryFile; readonly keys: ConnectLibraryKeyFile }> {
  return held.rows
    .filter((row) => row.entry === entry)
    .sort((one, other) => one.statement - other.statement || (one.row < other.row ? -1 : 1))
    .flatMap(({ row }) => standing.rows.get(row)?.counts ?? [])
    .flatMap((file) => (file.holds.kind === "keys" ? [{ file, keys: file.holds.keys }] : []));
}

/**
 * The next key file of this computer's row, or nothing when its newest one
 * still says all there is to say.
 */
export function planLibraryKeyFile(input: {
  readonly held: LibraryHeld;
  readonly standing: LibraryStanding;
  /** Its newest key file, and which lock keys that one hands on. Nothing before its row begins. */
  readonly newest?: { readonly keys: ConnectLibraryKeyFile; readonly ring: ReadonlySet<string> };
  /** Every lock key it has, by what each is shown by. */
  readonly lockKeys: ReadonlySet<string>;
  /** Where it ends the rows of a computer it is about to take off. */
  readonly ends?: ReadonlyArray<LibraryExtent & { readonly row: string }>;
  /** What stood on the list it went by before this one, whose rows it brings along. */
  readonly earlier?: LibraryStanding;
}): LibraryKeyFilePlan | undefined {
  const { earlier, ends = [], held, lockKeys, newest, standing } = input;
  const { computers } = held.list;
  const ranks = ranksOf(held);
  const others = [...computers.values()].filter(
    ({ entry, off }) => off === undefined && entry !== held.own && standing.knows.has(entry),
  );
  const receivers = others.flatMap(({ entry }) => {
    const statement = keyFilesOf(held, standing, entry).at(-1)?.keys.statement;
    return statement === undefined
      ? []
      : [{ entry, statement: statement.number, receivingKey: statement.receivingKey }];
  });
  const codesGone = new Map([...(earlier?.codesGone ?? []), ...standing.codesGone]);
  const codeRanks = codeRanksOf(held, ranks, codesGone);
  const byCode = ({ signs }: { readonly signs: string }) => signs;
  const rankOfCode = ({ signs }: { readonly signs: string }) => codeRanks.get(signs) ?? LAST;
  const withRow = new Set(held.rows.map(({ entry }) => entry));
  const plan = {
    ring: ringOf(held, ranks, lockKeys),
    receivers: sorted(receivers, ({ entry }) => entry),
    knows: [
      ...most(
        [...new Set([...standing.knows, ...(earlier?.knows ?? [])])],
        CONNECT_LIBRARY_MOST.knows,
        (entry) => [computers.has(entry) ? 0 : withRow.has(entry) ? 1 : 2, 0, 0, entry],
      ),
    ].sort(),
    stopped: stoppedRows({ held, standing, ends, earlier, ranks }),
    tookOff: [...computers.values()]
      .flatMap(({ entry, off }) =>
        off === undefined || off.by !== held.own || entry === held.own ? [] : [off.entry],
      )
      .sort(),
    codes: sorted(
      most(
        standing.codes.filter(({ signs }) => !codesGone.has(signs)),
        CONNECT_LIBRARY_MOST.codes,
        rankOfCode,
      ),
      byCode,
    ),
    codesGone: sorted(
      most(
        [...codesGone].map(([signs, why]) => ({ signs, why })),
        // Room for those that a new code takes the place of.
        CONNECT_LIBRARY_MOST.codesGone - CONNECT_LIBRARY_MOST.codes,
        rankOfCode,
      ),
      byCode,
    ),
  };
  if (newest === undefined) return { ...plan, lockKey: "new", when: "now" };
  const { keys, ring } = newest;
  // Others hand its lock key on in rings of their own, to computers and codes that
  // this one never gave it to. So whoever went since the key was made may have it.
  const madeIn = keyFilesOf(held, standing, held.own).find(
    (each) => each.keys.lockKey === keys.lockKey,
  );
  const lost =
    madeIn === undefined ||
    [...computers.values()].some(({ off }) => (off?.after ?? -1) >= madeIn.file.list.entries) ||
    plan.codesGone.some(({ signs }) => !madeIn.keys.codesGone.some((gone) => gone.signs === signs));
  const said = JSON.stringify([
    sorted(keys.receivers, ({ entry }) => entry).map(({ entry, statement }) => [entry, statement]),
    [...keys.knows].sort(),
    [...keys.stopped].sort(byStop).map(stopParts),
    [...keys.tookOff].sort(),
    sorted(keys.codes, ({ signs }) => signs).map(({ signs }) => signs),
    sorted(keys.codesGone, ({ signs }) => signs).map(({ signs }) => signs),
  ]);
  const toSay = JSON.stringify([
    plan.receivers.map(({ entry, statement }) => [entry, statement]),
    plan.knows,
    plan.stopped.map(stopParts),
    plan.tookOff,
    plan.codes.map(({ signs }) => signs),
    plan.codesGone.map(({ signs }) => signs),
  ]);
  if (lost) return { ...plan, lockKey: "new", when: "now" };
  if (said !== toSay) return { ...plan, lockKey: "same", when: "now" };
  const lacks = plan.ring.some((key) => !ring.has(key));
  return lacks ? { ...plan, lockKey: "same", when: "soon" } : undefined;
}

function sorted<T>(all: ReadonlyArray<T>, by: (one: T) => string): ReadonlyArray<T> {
  return [...all].sort((one, other) => (by(one) < by(other) ? -1 : 1));
}
const byStop = (one: LibraryStop, other: LibraryStop): number =>
  one.row === other.row ? other.number - one.number : one.row < other.row ? -1 : 1;
const stopParts = ({ digest, keys, kind, number, row }: LibraryStop) => [
  row,
  number,
  digest,
  kind,
  keys.number,
  keys.digest,
];

/** Every row that goes no further, as far as this computer can say. One that waits is left out. */
function stoppedRows(input: {
  readonly held: LibraryHeld;
  readonly standing: LibraryStanding;
  readonly ends: ReadonlyArray<LibraryExtent & { readonly row: string }>;
  readonly earlier?: LibraryStanding | undefined;
  readonly ranks: ReadonlyMap<string, Rank>;
}): ReadonlyArray<LibraryStop> {
  const { earlier, ends, held, ranks, standing } = input;
  const stopped = new Map<string, Pick<LibraryStop, "kind"> & { readonly to: LibraryExtent }>();
  const read = (row: string, { breaks, counts, reach }: LibraryRowStanding) => {
    if (reach.kind === "end") stopped.set(row, { kind: "end", to: reach.to });
    else {
      const isToThere = reach.kind === "reading" || reach.kind === "waits";
      const to = isToThere ? reach.to : libraryExtentOf(counts, breaks);
      // That it read nothing of a row says nothing.
      if (to.number > 0) stopped.set(row, { kind: "reading", to });
    }
  };
  // On another list every row of the one before has stopped, also those of computers that were in.
  for (const [row, each] of earlier?.rows ?? []) read(row, each);
  for (const [row, each] of standing.rows) {
    if (each.reach.kind !== "whole" && each.reach.kind !== "waits") read(row, each);
  }
  for (const { row, ...to } of ends) stopped.set(row, { kind: "end", to });
  const isEndedHere = new Set([
    ...ends.map(({ row }) => row),
    ...held.rows.flatMap(({ entry, row }) =>
      entry !== held.own && held.list.computers.get(entry)?.off?.by === held.own ? [row] : [],
    ),
  ]);
  const said: Array<{ readonly rank: Rank; readonly stops: ReadonlyArray<LibraryStop> }> = [];
  for (const [row, { kind, to }] of stopped) {
    const [group, turn, place] = ranks.get(row) ?? LAST;
    if (kind === "end") {
      const rank: Rank = isEndedHere.has(row)
        ? [ENDED, -to.number, 0, row]
        : [group, turn, place, row];
      // Half of an end would be another end.
      said.push({ rank, stops: libraryStretchesOf(to).map((each) => ({ ...each, row, kind })) });
    } else {
      for (const [at, each] of libraryReadingOf(to).entries()) {
        said.push({ rank: [group, turn + at, place, row], stops: [{ ...each, row, kind }] });
      }
    }
  }
  let room: number = CONNECT_LIBRARY_MOST.rows;
  return said
    .sort((one, other) => byRank(one.rank, other.rank))
    .flatMap(({ stops }) => {
      if (stops.length > room) return [];
      room -= stops.length;
      return stops;
    })
    .sort(byStop);
}

/**
 * Where this computer ends the rows of one it is about to take off: each at the
 * last file it read and found good, with the last one before each break. Nothing
 * when it cannot say, since it does not know that computer or was given the key
 * that none of its rows began with. One row more that does not open prevents nothing.
 */
export function libraryEndsOf(input: {
  readonly held: LibraryHeld;
  readonly standing: LibraryStanding;
  readonly lockKeys: ReadonlySet<string>;
  readonly acceptance: LibraryAcceptance;
}):
  | {
      readonly ends: ReadonlyArray<LibraryExtent & { readonly row: string }>;
      /**
       * Good files that may be past an end: this computer was not given their
       * key yet, or there are more breaks before them than an end names.
       */
      readonly leftOut: number;
    }
  | undefined {
  const { acceptance, held, lockKeys, standing } = input;
  const ends: Array<LibraryExtent & { readonly row: string }> = [];
  let leftOut = 0;
  let canSay = false;
  for (const { entry, files, row, shut } of [...held.rows].sort(byStatement)) {
    if (entry !== acceptance.entry) continue;
    const first = files.get(1)?.holds;
    const read = standing.rows.get(row);
    if (read === undefined) return undefined;
    if (first?.kind === "keys" && lockKeys.has(first.keys.lockKey)) canSay = true;
    // One that is there and does not open is past the end, and so is all that follows.
    let past = Infinity;
    for (const [number, why] of shut ?? []) {
      if (number < past) past = number;
      if (why === "no-key") leftOut += 1;
    }
    const upTo = libraryExtentOf(
      read.counts.filter(({ number }) => number < past),
      read.breaks,
    );
    const end = libraryEndAt(libraryStretchesOf(upTo));
    leftOut += read.counts.filter(({ number }) => number > end.number && number < past).length;
    ends.push({ row, ...end });
  }
  return canSay ? { ends, leftOut } : undefined;
}

/** The newest file of each other row that this computer had read, for what it sends next to name. */
export function librarySeenOf(input: {
  readonly held: LibraryHeld;
  readonly standing: LibraryStanding;
  /** Its own row, which needs no saying. */
  readonly row: string;
}): ReadonlyArray<Pick<ConnectLibraryFilePoint, "number" | "digest"> & { readonly row: string }> {
  const { held, row: own, standing } = input;
  const ranks = ranksOf(held);
  const seen = [...standing.rows].flatMap(([row, { counts }]) => {
    const last = counts.at(-1);
    return last === undefined || row === own
      ? []
      : [{ row, number: last.number, digest: last.digest }];
  });
  return sorted(
    most(seen, CONNECT_LIBRARY_MOST.rows, ({ row }) => ranks.get(row) ?? LAST),
    ({ row }) => row,
  );
}

/**
 * Whether a file that counts was deleted for good, so that nobody hands it back
 * to a service that lost it. No note can say that of a key file or of a note.
 */
export function libraryDeleted({
  rows,
}: LibraryStanding): (row: string, file: LibraryFile) => boolean {
  const gone = new Map<string, Set<string>>();
  for (const { counts } of rows.values()) {
    for (const { holds } of counts) {
      if (holds.kind !== "note") continue;
      for (const { digest, number, row } of holds.gone) {
        const digests = gone.get(`${row}/${String(number)}`) ?? new Set();
        gone.set(`${row}/${String(number)}`, digests.add(digest));
      }
    }
  }
  return (row, { digest, holds, number }) =>
    holds.kind === "change" && gone.get(`${row}/${String(number)}`)?.has(digest) === true;
}

/** Why a computer may not add a locked file to its row yet, or nothing. */
export function libraryMustWaitFor(input: {
  readonly standing: LibraryStanding;
  readonly plan: LibraryKeyFilePlan | undefined;
  /** Rows that the person let it go on without the rest of the list for, and how much each named. */
  readonly goesOn?: ReadonlyMap<string, number>;
}): "list" | "key-file" | undefined {
  // Somebody it knows had more of the list, so somebody may have been taken off.
  // One that is off itself has nothing more to say about who else is.
  for (const [row, { ahead, reach }] of input.standing.rows) {
    if (reach.kind === "whole" && ahead > (input.goesOn?.get(row) ?? 0)) return "list";
  }
  return input.plan?.when === "now" ? "key-file" : undefined;
}
