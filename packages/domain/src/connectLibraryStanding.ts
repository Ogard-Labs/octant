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
} from "@octant/contracts/connect-library";
import { countLibraryRows, LibraryTold } from "./connectLibraryCounting";
import {
  LIBRARY_NOTHING,
  libraryEndAt,
  libraryExtentOf,
  libraryExtentWith,
  type LibraryAcceptance,
  type LibraryExtent,
  type LibraryFile,
  type LibraryList,
  type LibraryReach,
  type LibraryRow,
  type LibraryRowStanding,
  type LibraryStretch,
} from "./connectLibraryRows";

/** What one computer has to go by. */
export interface LibraryHeld extends LibraryView {
  /** Its own acceptance on that list. */
  readonly own: string;
}

/** What a library can be read from, also by one that is not on the list yet. */
export interface LibraryView {
  readonly list: LibraryList;
  /** Every other list of the person, as rows here may have been begun on one. */
  readonly earlier: ReadonlyArray<LibraryList>;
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

interface Reading {
  readonly held: LibraryView;
  /** By id. Its own comes first, and nothing that calls itself the same takes its place. */
  readonly lists: ReadonlyMap<string, LibraryList>;
  /** Every acceptance of a computer on any of them, by entry. */
  readonly accepted: ReadonlyMap<
    string,
    { readonly acceptance: LibraryAcceptance; readonly list: LibraryList }
  >;
  /** By acceptance. Of one that began a row more than once, the last statement comes last. */
  readonly byEntry: ReadonlyMap<string, ReadonlyArray<LibraryRow>>;
}

/** Nothing gets here: what was told is kept long before, and then only grows. */
const LAST_ROUND = 5_000;

export function libraryStanding(held: LibraryView): LibraryStanding {
  const lists = new Map([[held.list.id, held.list]]);
  for (const list of held.earlier) if (!lists.has(list.id)) lists.set(list.id, list);
  const accepted = new Map(
    [...lists.values()].flatMap((list) =>
      [...list.computers].map(([entry, acceptance]) => [entry, { acceptance, list }] as const),
    ),
  );
  const byEntry = new Map<string, LibraryRow[]>();
  for (const row of held.rows) {
    const rows = byEntry.get(row.entry);
    if (rows === undefined) byEntry.set(row.entry, [row]);
    else rows.push(row);
  }
  for (const rows of byEntry.values()) rows.sort(byStatement);
  const reading: Reading = { held, lists, accepted, byEntry };

  let knows: ReadonlySet<string> = new Set([
    ...held.knows,
    ...(held.own === undefined ? [] : [held.own]),
  ]);
  let rows: ReadonlyMap<string, LibraryRowStanding> = new Map();
  let told = new LibraryTold();
  for (let round = 1; round < LAST_ROUND; round += 1) {
    const reaches = reachesOf(reading, { knows, rows, told });
    // Two that were both taken off can contradict each other so that no answer
    // lasts. Where that goes on, what was once told stays told.
    if (round <= accepted.size + 4) told = new LibraryTold();
    const now = countLibraryRows({
      list: held.list,
      lists,
      rows: held.rows,
      reaches,
      read: held.read,
      suspects: held.suspects,
      told,
    });
    const more = new Set(knows);
    for (const { counts } of now.values()) {
      for (const { holds } of counts) {
        if (holds.kind !== "keys") continue;
        // What is on no list here is nobody.
        for (const entry of holds.keys.knows) if (accepted.has(entry)) more.add(entry);
      }
    }
    const settled = more.size === knows.size && sameRows(rows, now);
    knows = more;
    rows = now;
    if (settled) break;
  }
  return { knows, rows, ...codesOf(held, rows) };
}

const byStatement = (one: LibraryRow, other: LibraryRow): number =>
  one.statement - other.statement || (one.row < other.row ? -1 : 1);

function sameRows(
  one: ReadonlyMap<string, LibraryRowStanding>,
  other: ReadonlyMap<string, LibraryRowStanding>,
): boolean {
  const shape = (rows: ReadonlyMap<string, LibraryRowStanding>) =>
    JSON.stringify(
      [...rows]
        .map(([row, { copied, counts, reach }]) => [row, reach, copied, counts.length])
        .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
    );
  return one.size === other.size && shape(one) === shape(other);
}

// How far each row may count.

const READING: LibraryReach = { kind: "reading", to: LIBRARY_NOTHING };

/** What counted, and what was told by it, the last time round. */
interface Before {
  readonly knows: ReadonlySet<string>;
  readonly rows: ReadonlyMap<string, LibraryRowStanding>;
  readonly told: LibraryTold;
}

/** A row that has none is of nobody that this computer knows, or was brought along by nobody. */
function reachesOf(reading: Reading, before: Before): ReadonlyMap<string, LibraryReach> {
  const { accepted, byEntry, held } = reading;
  const reaches = new Map<string, LibraryReach>();
  for (const [entry, all] of byEntry) {
    const found = accepted.get(entry);
    if (found === undefined || !before.knows.has(entry)) continue;
    const { acceptance, list } = found;
    const { off } = acceptance;
    const isHere = list === held.list;
    const isSuspect = held.suspects?.has(acceptance.member) === true;
    // Rows begun on another list count where somebody brings them along.
    const rows = all.filter(({ row }) => before.told.stopped.has(row));
    if (off === undefined) {
      for (const row of isHere ? all : rows) {
        const isWhole = isHere && !isSuspect && row === all.at(-1);
        const reach = isWhole ? ({ kind: "whole" } as const) : READING;
        reaches.set(row.row, reach);
      }
    } else if (off.by === entry) {
      for (const row of isHere ? all : rows) {
        // On a list that it can still add to, only what somebody had read says that it went.
        const files = isHere && !isSuspect ? row.files.values() : before.rows.get(row.row)?.counts;
        reaches.set(row.row, whereItWent(files ?? [], off.after) ?? READING);
      }
    } else {
      const reachOf = reachOfOneTakenOff(reading, before, { acceptance, list, isHere });
      for (const row of isHere ? all : rows) reaches.set(row.row, reachOf(row));
    }
  }
  return reaches;
}

/** It writes nothing after it said that it goes, so the first time it did is it. */
function whereItWent(files: Iterable<LibraryFile>, after: number): LibraryReach | undefined {
  let left: LibraryFile | undefined;
  for (const file of files) {
    const { holds, list, number } = file;
    if (holds.kind !== "keys" || holds.keys.leaving !== true || list.entries > after) continue;
    if (left === undefined || number < left.number) left = file;
  }
  return left && { kind: "left", to: libraryExtentOf([left]) };
}

/** With nobody left who could still say more, it goes as far as others had read it. */
const waiting = (held: LibraryView, row: string): LibraryReach =>
  held.suspects === undefined
    ? { kind: "waits", to: held.read.get(row) ?? LIBRARY_NOTHING }
    : READING;

/** How far the rows count of a computer that another took off a list. */
function reachOfOneTakenOff(
  reading: Reading,
  before: Before,
  given: {
    readonly acceptance: LibraryAcceptance;
    readonly list: LibraryList;
    readonly isHere: boolean;
  },
): (row: LibraryRow) => LibraryReach {
  const { byEntry, held } = reading;
  const { acceptance, isHere, list } = given;
  const { off } = acceptance;
  const wait = ({ row }: LibraryRow) => waiting(held, row);
  if (off === undefined || !before.knows.has(off.by)) return () => READING;
  const remover = byEntry.get(off.by) ?? [];
  if (remover.length === 0) {
    // It may never have had a row. Where somebody who is in found an end after
    // the removal, its row is what is held back.
    const { ended } = before.told;
    return (row) => (isHere && (ended.get(row.row) ?? 0) > off.after ? wait(row) : READING);
  }
  const rows = remover.flatMap(({ row }) => before.rows.get(row) ?? []);
  if (rows.some(({ reach }) => reach.kind === "waits")) return wait;
  const keyFiles = rows.flatMap(({ counts }) =>
    counts.flatMap(({ holds, list: at }) =>
      holds.kind === "keys" && at.id === list.id ? [{ entries: at.entries, keys: holds.keys }] : [],
    ),
  );
  const said = keyFiles.find(({ keys }) => keys.tookOff.includes(off.entry));
  // One that is in says so as soon as it can. It goes by its own word itself.
  const isIn = isHere && list.computers.get(off.by)?.off === undefined;
  if (said === undefined && isIn && off.by !== held.own) return wait;
  // What it said right after counts before what it wrote ahead of doing it, which
  // still holds for a row that there was no more room for.
  const ends = endsIn([
    ...keyFiles.flatMap(({ entries, keys }) => (entries <= off.after ? [keys] : [])),
    ...(said === undefined ? [] : [said.keys]),
  ]);
  return ({ row }) => ends.get(row) ?? READING;
}

/** The ends that some key files set, from the last that says one of each row. */
function endsIn(keyFiles: ReadonlyArray<ConnectLibraryKeyFile>): ReadonlyMap<string, LibraryReach> {
  const ends = new Map<string, LibraryReach>();
  for (const { stopped } of keyFiles) {
    const said = new Map<string, LibraryStretch[]>();
    for (const { digest, keys, kind, number, row } of stopped) {
      if (kind !== "end") continue;
      const stretch = { number, digest, keys };
      const had = said.get(row);
      if (had === undefined) said.set(row, [stretch]);
      else had.push(stretch);
    }
    for (const [row, stretches] of said) {
      ends.set(row, { kind: "end", to: libraryEndAt(stretches) });
    }
  }
  return ends;
}

// Recovery codes.

/** Of two reasons that are given for one code, the one that comes first here. */
const WHY_GONE: ReadonlyArray<ConnectLibraryCodeGone> = ["used", "taken-off", "replaced"];

function codesOf(
  held: LibraryView,
  rows: ReadonlyMap<string, LibraryRowStanding>,
): Pick<LibraryStanding, "codes" | "codesGone"> {
  const made = new Map<string, LibraryCode>();
  const gone = new Map<string, ConnectLibraryCodeGone>();
  const goes = (signs: string, why: ConnectLibraryCodeGone) => {
    const had = gone.get(signs);
    if (had === undefined || WHY_GONE.indexOf(why) < WHY_GONE.indexOf(had)) gone.set(signs, why);
  };
  for (const [row, { counts }] of rows) {
    let last: string | undefined;
    for (const { holds, number } of counts) {
      if (holds.kind !== "keys") continue;
      for (const { signs, why } of holds.keys.codesGone) goes(signs, why);
      // Anyone can write a code's public halves. Only the code signs.
      const code = holds.keys.codes.find(
        (each) => each.signs === holds.code && each.made.row === row && each.made.number === number,
      );
      if (code === undefined) continue;
      const { receives, signs } = code;
      made.set(signs, { signs, receives, made: { row, number } });
      // Whoever makes one knows those that it made before.
      if (last !== undefined) goes(last, "replaced");
      last = signs;
    }
  }
  // The code signs, whoever's row it is in, so this holds for rows nobody here knows.
  const memberOf = new Map(held.rows.map(({ member, row }) => [row, member]));
  const atHand = new Map<string, Array<{ readonly signs: string; readonly entry: string }>>();
  for (const { entry, files, member, row } of held.rows) {
    for (const { holds, number } of files.values()) {
      const signs = holds.kind === "keys" ? holds.code : undefined;
      const code = made.get(signs ?? "");
      if (signs === undefined || code === undefined) continue;
      const had = atHand.get(member);
      if (had === undefined) atHand.set(member, [{ signs, entry }]);
      else had.push({ signs, entry });
      if (code.made.row !== row || code.made.number !== number) goes(signs, "used");
    }
  }
  // Whoever has a computer that is off may have every code that it ever had at
  // hand, also from a list before this one or from when it was in before. That it
  // took itself off says nothing, since a thief can do that too.
  const at = new Map(held.list.digests.map((digest, index) => [digest, index]));
  for (const { member, off } of held.list.computers.values()) {
    if (off === undefined) continue;
    for (const { entry, signs } of atHand.get(member) ?? []) {
      if ((at.get(entry) ?? -1) <= off.after) goes(signs, "taken-off");
    }
  }
  // One from an earlier list whose computer never came to this one: that computer
  // may be why the list was started over.
  const cameAlong = new Set([...held.list.computers.values()].map(({ member }) => member));
  for (const { made: place, signs } of made.values()) {
    if (!cameAlong.has(memberOf.get(place.row) ?? "")) goes(signs, "taken-off");
  }
  return {
    codes: [...made.values()].filter(({ signs }) => !gone.has(signs)).sort(bySigns),
    // One that nobody made is nothing to say anything about.
    codesGone: new Map([...gone].filter(([signs]) => made.has(signs))),
  };
}

const bySigns = (one: LibraryCode, other: LibraryCode): number =>
  one.signs < other.signs ? -1 : 1;

/**
 * How far this computer has come in each row, to go by next time. Only what it
 * has and found good, never what somebody else says there is. It does not go
 * back, so neither a file that is lost nor an end that turns out false takes
 * away what it had read.
 */
export function libraryProgress(
  read: ReadonlyMap<string, LibraryExtent>,
  standing: LibraryStanding,
): ReadonlyMap<string, LibraryExtent> {
  const next = new Map(read);
  for (const [row, { beforeDeleted, breaks, counts }] of standing.rows) {
    const come = libraryExtentOf(counts, new Set([...breaks, ...beforeDeleted]));
    next.set(row, libraryExtentWith(come, counts, read.get(row) ?? LIBRARY_NOTHING));
  }
  return next;
}
