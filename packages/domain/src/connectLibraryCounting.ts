// Which files of each row count, once it is clear how far each row may. Files
// speak for each other: one that counts fixes the one before it, and names
// files of other rows. So this begins with what is sure and goes on until
// nothing new is said. What is said only ever adds, and each place is looked at
// again only when something new is said of it, so false words from a stolen
// computer take nothing from true ones and cost little.
// docs/design/connect-artifact-library.md, "Which files count", owns the rules.

import { LIBRARY_FIRST } from "./connectLibraryForms";
import {
  libraryExtentOf,
  libraryListPoint,
  type LibraryExtent,
  type LibraryFile,
  type LibraryGap,
  type LibraryList,
  type LibraryPoint,
  type LibraryReach,
  type LibraryRow,
  type LibraryRowStanding,
} from "./connectLibraryRows";

type Places<T> = Map<string, Map<number, T>>;

/** What the files that count say about other files. */
export class LibraryTold {
  /** Every digest that is given for a place. */
  readonly digests: Places<Set<string>> = new Map();
  /** Those that only somebody gives whose word alone is not enough. They count no further than others had read. */
  readonly doubtful: Places<Set<string>> = new Map();
  /** Files that notes name as deleted, each with what it gives for the place before it. */
  readonly deleted: Places<Map<string, Set<string>>> = new Map();
  /** How far each row goes by what this computer has read itself, or others whose word is enough. */
  readonly furthest = new Map<string, number>();
  /** How far each row goes by the word of those that are in, so that what is not here is missed. */
  readonly awaited = new Map<string, number>();
  /** Rows that somebody says have stopped. */
  readonly stopped = new Set<string>();
  /** Rows that one that is in says had an end, and how much of its list it had when it last did. */
  readonly ended = new Map<string, number>();
}

/** Whose word it is. */
interface Speaker {
  readonly row: string;
  /** Its word is enough for how far somebody had read. */
  readonly isSure: boolean;
  /** Its computer is in, or nobody is and it is no suspect. */
  readonly isHeard: boolean;
}

interface Passed {
  /** What may stand at the place before it. */
  readonly before: ReadonlySet<string>;
  /** Which file was there follows from the end of the row, and not from what somebody saw. */
  readonly isFixed: boolean;
}

/** A row that stopped, on the way back from the last place that is known. */
interface Walk {
  readonly row: LibraryRow;
  readonly reach: LibraryReach;
  readonly speaker: Speaker;
  /** Nothing past this counts. */
  readonly most: number;
  readonly counts: Map<number, LibraryFile>;
  /** Where a file is deleted, by a note. */
  readonly passed: Map<number, Passed>;
  /** Its key files, by what the row says itself, or its end. A note never names one of those. */
  readonly keyFiles: Map<number, Set<string>>;
  /** Those that the end of the row names, and each of them the one before it. No other stands there. */
  readonly endKeys: Map<number, string>;
  /** Places to look at again. */
  readonly due: Set<number>;
}

export interface LibraryCount {
  readonly list: LibraryList;
  /** By id: that one and every other list of the person. */
  readonly lists: ReadonlyMap<string, LibraryList>;
  readonly rows: ReadonlyArray<LibraryRow>;
  readonly reaches: ReadonlyMap<string, LibraryReach>;
  /** How far this computer had come before. */
  readonly read: ReadonlyMap<string, LibraryExtent>;
  readonly suspects?: ReadonlySet<string> | undefined;
  /** What was said already. More is added to it. */
  readonly told: LibraryTold;
}

export function countLibraryRows(input: LibraryCount): ReadonlyMap<string, LibraryRowStanding> {
  return new Counting(input).all();
}

class Counting {
  readonly #input: LibraryCount;
  readonly #told: LibraryTold;
  readonly #walks = new Map<string, Walk>();
  readonly #queue: Array<readonly [Walk, number]> = [];

  constructor(input: LibraryCount) {
    this.#input = input;
    this.#told = input.told;
  }

  all(): ReadonlyMap<string, LibraryRowStanding> {
    const { list, lists, reaches, read, suspects } = this.#input;
    // By name, so the order they came in makes no difference.
    const rows = [...this.#input.rows].sort((one, other) => (one.row < other.row ? -1 : 1));
    const speakerOf = ({ entry, member, row }: LibraryRow, isIn: boolean): Speaker => {
      // Of a row that was brought along, whoever did that says how far it was read. What
      // it says itself may be from somebody that the person never let in here again.
      if (suspects === undefined) {
        return { row, isSure: list.computers.has(entry), isHeard: isIn };
      }
      const isSuspect = suspects.has(member);
      return { row, isSure: !isSuspect, isHeard: !isSuspect };
    };
    const standing = new Map<string, LibraryRowStanding>();
    for (const row of rows) {
      const reach = reaches.get(row.row);
      if (reach === undefined || reach.kind === "whole") continue;
      const walk: Walk = {
        row,
        reach,
        speaker: speakerOf(row, false),
        most: reach.kind === "reading" ? Infinity : reach.to.number,
        counts: new Map(),
        passed: new Map(),
        keyFiles: new Map(),
        endKeys: new Map(),
        due: new Set(),
      };
      this.#walks.set(row.row, walk);
      if (reach.kind !== "reading") {
        this.#look(walk, reach.to.number);
        this.#names(walk, reach.to.keys, true);
      }
      for (const places of [this.#told.digests, this.#told.doubtful, this.#told.deleted]) {
        for (const number of places.get(row.row)?.keys() ?? []) this.#look(walk, number);
      }
    }
    this.#settle();
    const itself: Speaker = { row: "", isSure: true, isHeard: true };
    for (const [row, { keys, ...point }] of read) {
      this.#says(itself, { row, ...point });
      this.#says(itself, { row, ...keys });
    }
    for (const row of rows) {
      if (reaches.get(row.row)?.kind !== "whole") continue;
      const { copied, counts } = wholeRow(row, list, read.get(row.row));
      const speaker = speakerOf(row, true);
      for (const file of counts) this.#tell(speaker, file);
      standing.set(row.row, {
        reach: { kind: "whole" },
        counts,
        copied,
        missing: [],
        ahead: aheadOf(counts, lists),
      });
    }
    this.#settle();
    for (const row of rows) {
      const whole = standing.get(row.row);
      if (whole !== undefined) {
        const gone = new Set(this.#told.deleted.get(row.row)?.keys());
        for (const { holds } of whole.counts) {
          if (holds.kind === "keys") gone.delete(holds.keys.previousKeys.number);
        }
        const missing = whole.copied ? [] : this.#missing(row, whole.counts, gone, Infinity);
        standing.set(row.row, { ...whole, missing });
        continue;
      }
      const walk = this.#walks.get(row.row);
      if (walk === undefined) continue;
      const counts = [...walk.counts.values()].sort((one, other) => one.number - other.number);
      standing.set(row.row, {
        reach:
          walk.reach.kind === "reading"
            ? { kind: "reading", to: libraryExtentOf(counts) }
            : walk.reach,
        counts,
        missing: this.#missing(row, counts, walk.passed.keys(), walk.most),
        copied: false,
        ahead: aheadOf(counts, lists),
      });
    }
    return standing;
  }

  #look(walk: Walk, number: number): void {
    if (number < 1 || number > walk.most || walk.due.has(number)) return;
    walk.due.add(number);
    this.#queue.push([walk, number]);
  }

  #settle(): void {
    for (let next = 0; next < this.#queue.length; next += 1) {
      const [walk, number] = this.#queue[next] ?? [];
      if (walk === undefined || number === undefined) continue;
      walk.due.delete(number);
      this.#place(walk, number);
    }
    this.#queue.length = 0;
  }

  /** Whether the end of the row and the files up to it say which one is at a place. */
  #isFixed({ counts, passed, reach }: Walk, number: number): boolean {
    if (reach.kind !== "whole" && reach.kind !== "reading" && reach.to.number === number)
      return true;
    return counts.has(number + 1) || passed.get(number + 1)?.isFixed === true;
  }

  /** What stands at a place: only what the one after it names, or else what anybody does. */
  #stands(walk: Walk, number: number, digest: string): boolean {
    const { counts, endKeys, keyFiles, passed, reach } = walk;
    if (reach.kind !== "whole" && reach.kind !== "reading" && reach.to.number === number) {
      return digest === reach.to.digest;
    }
    const fixed = endKeys.get(number);
    if (fixed !== undefined) return digest === fixed;
    const after = counts.get(number + 1);
    if (after !== undefined) return digest === after.previous;
    const gone = passed.get(number + 1);
    if (keyFiles.get(number)?.has(digest) || gone?.before.has(digest) === true) return true;
    // Without an end, a note that is not true would otherwise take away what others had read.
    const isSettled = reach.kind !== "reading" && gone?.isFixed === true;
    return !isSettled && this.#isNamed(walk, number, digest);
  }

  #isNamed({ reach, row: { row } }: Walk, number: number, digest: string): boolean {
    const { digests, doubtful, furthest } = this.#told;
    if (digests.get(row)?.get(number)?.has(digest) === true) return true;
    if (doubtful.get(row)?.get(number)?.has(digest) !== true) return false;
    return reach.kind !== "reading" || number <= (furthest.get(row) ?? 0);
  }

  /** Whether the file at a place stands, or was deleted, or neither. The one before may follow. */
  #place(walk: Walk, number: number): void {
    const { counts, passed, row, speaker } = walk;
    const file = row.files.get(number);
    if (file !== undefined && this.#stands(walk, number, file.digest)) {
      if (counts.has(number)) return;
      counts.set(number, file);
      passed.delete(number);
      const { holds } = file;
      if (holds.kind === "keys" && holds.keys.previousKeys.number < number) {
        this.#names(walk, holds.keys.previousKeys, walk.endKeys.get(number) === file.digest);
      }
      this.#tell(speaker, file);
      this.#look(walk, number - 1);
      return;
    }
    const before = new Set<string>();
    if (!walk.keyFiles.has(number) && !walk.endKeys.has(number)) {
      for (const [digest, previous] of this.#told.deleted.get(row.row)?.get(number) ?? []) {
        if (this.#stands(walk, number, digest)) for (const each of previous) before.add(each);
      }
    }
    const stood = counts.delete(number);
    const had = passed.get(number);
    const isFixed = this.#isFixed(walk, number);
    if (before.size === 0) passed.delete(number);
    else passed.set(number, { before, isFixed });
    const same =
      (had?.before.size ?? 0) === before.size &&
      (before.size === 0 || had?.isFixed === isFixed) &&
      [...before].every((each) => had?.before.has(each) === true);
    if (stood || !same) this.#look(walk, number - 1);
  }

  /** A key file names the one before it, past files that do not open. */
  #names(walk: Walk, { digest, number }: LibraryPoint, isEnd: boolean): void {
    if (number === 0) return;
    const { endKeys, keyFiles } = walk;
    if (isEnd) endKeys.set(number, digest);
    else keyFiles.set(number, (keyFiles.get(number) ?? new Set()).add(digest));
    this.#look(walk, number);
  }

  #says(
    { isHeard, isSure, row: by }: Speaker,
    point: LibraryPoint & { readonly row: string },
  ): void {
    const { digest, number, row } = point;
    // Nothing that a row says about itself makes more of it count.
    if (number === 0 || row === by) return;
    const { awaited, digests, doubtful, furthest } = this.#told;
    if (isHeard && number > (awaited.get(row) ?? 0)) awaited.set(row, number);
    const walk = this.#walks.get(row);
    if (add(isSure ? digests : doubtful, row, number, digest) && walk !== undefined) {
      this.#look(walk, number);
    }
    const had = furthest.get(row) ?? 0;
    if (!isSure || number <= had) return;
    furthest.set(row, number);
    if (walk === undefined) return;
    for (const each of doubtful.get(row)?.keys() ?? []) {
      if (each > had && each <= number) this.#look(walk, each);
    }
  }

  #tell(speaker: Speaker, { holds, list }: LibraryFile): void {
    const { deleted, ended, stopped } = this.#told;
    if (holds.kind === "keys") {
      for (const { digest, keys, kind, number, row } of holds.keys.stopped) {
        this.#says(speaker, { row, number, digest });
        this.#says(speaker, { row, ...keys });
        stopped.add(row);
        if (kind === "end" && speaker.isHeard) {
          ended.set(row, Math.max(ended.get(row) ?? 0, list.entries));
        }
      }
      return;
    }
    for (const seen of holds.seen) this.#says(speaker, seen);
    if (holds.kind !== "note") return;
    for (const { digest, number, previous, row } of holds.note.files) {
      const numbers = deleted.get(row) ?? new Map<number, Map<string, Set<string>>>();
      deleted.set(row, numbers);
      const files = numbers.get(number) ?? new Map<string, Set<string>>();
      numbers.set(number, files);
      files.set(digest, (files.get(digest) ?? new Set()).add(previous));
      const walk = this.#walks.get(row);
      if (walk !== undefined) this.#look(walk, number);
    }
  }

  /** What is not there and was not deleted, up to the last that counts or that somebody waits for. */
  #missing(
    { row, shut }: LibraryRow,
    counts: ReadonlyArray<LibraryFile>,
    gone: Iterable<number>,
    most: number,
  ): ReadonlyArray<LibraryGap> {
    const top = Math.max(
      counts.at(-1)?.number ?? 0,
      Math.min(most, this.#told.awaited.get(row) ?? 0),
    );
    // A number may be as large as whoever wrote it liked, so nothing here counts up to it.
    const there = [...counts.map(({ number }) => number), ...(shut?.keys() ?? []), ...gone]
      .filter((number) => number > 0 && number <= top)
      .sort((one, other) => one - other);
    const missing: LibraryGap[] = [];
    let last = 0;
    for (const number of there) {
      if (number > last + 1) missing.push({ from: last + 1, to: number - 1 });
      last = number;
    }
    if (top > last) missing.push({ from: last + 1, to: top });
    return missing;
  }
}

/** Says whether it was not there already. */
function add(places: Places<Set<string>>, row: string, number: number, digest: string): boolean {
  if (number === 0) return false;
  const numbers = places.get(row) ?? new Map<number, Set<string>>();
  places.set(row, numbers);
  const digests = numbers.get(number) ?? new Set<string>();
  numbers.set(number, digests);
  if (digests.has(digest)) return false;
  digests.add(digest);
  return true;
}

/**
 * All of a row whose computer is in. Two files that both name themselves as
 * what follows one place mean that its writing key was copied. Only the row's
 * own files can show that, never what a note says of one that is gone.
 */
function wholeRow(
  { files }: LibraryRow,
  list: LibraryList,
  read: LibraryExtent | undefined,
): { readonly counts: ReadonlyArray<LibraryFile>; readonly copied: boolean } {
  // What this computer had come to fixes what is before it, whatever it is handed later.
  let after = files.get(read?.number ?? 0);
  if (after?.digest !== read?.digest) after = undefined;
  const isSwapped = new Set<number>();
  for (; after !== undefined; after = files.get(after.number - 1)) {
    const before = files.get(after.number - 1);
    if (before === undefined || before.digest === after.previous) continue;
    isSwapped.add(before.number);
    break;
  }
  const counts: LibraryFile[] = [];
  for (const file of [...files.values()].sort((one, other) => one.number - other.number)) {
    if (isSwapped.has(file.number)) continue;
    const { digest, number } = counts.at(-1) ?? { digest: LIBRARY_FIRST, number: 0 };
    const isCopy =
      (file.number === number + 1 && file.previous !== digest) ||
      (file.list.id === list.id && libraryListPoint(list, file.list) === "other");
    if (isCopy) return { counts, copied: true };
    counts.push(file);
  }
  return { counts, copied: false };
}

/** The most entries that these files name of a list, when that is more than are held here. */
function aheadOf(
  counts: ReadonlyArray<LibraryFile>,
  lists: ReadonlyMap<string, LibraryList>,
): number {
  let most = 0;
  for (const { list: point } of counts) {
    const list = lists.get(point.id);
    if (list === undefined || libraryListPoint(list, point) !== "ahead") continue;
    most = Math.max(most, point.entries);
  }
  return most;
}
