// Which files of each row count, once it is clear how far each row may. Files
// speak for each other: one that counts fixes the one before it, and names
// files of other rows. So this begins with what is sure and goes on until
// nothing new is said. What is said only ever adds, and each place is looked at
// again only when something new is said of it, so false words from a stolen
// computer take nothing from true ones and cost little. What a note says came
// before a file that is gone was checked by that file's digest before it got here.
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
  /** Files that notes name as deleted, by digest, each with the digest of the one before it. */
  readonly deleted: Places<Map<string, string>> = new Map();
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

/** Where a file was deleted, by a note. */
interface Gone {
  /** What may stand at the place before it. */
  readonly before: Set<string>;
  /** It is certain which file was there, and so there is only one that came before it. */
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
  readonly gone: Map<number, Gone>;
  /** Its key files, by what the row says itself, or its end. A note never names one of those. */
  readonly keyFiles: Map<number, Set<string>>;
  /** Those that the end of the row names, and each of them the one before it. No other stands there. */
  readonly endKeys: Map<number, string>;
  /** Places to look at again. */
  readonly due: Set<number>;
  /** How often what stands at a place has changed. */
  readonly turns: Map<number, number>;
  /** Places that nobody whose word is enough had read as far as yet. */
  readonly later: Waiting;
}

/**
 * How often what stands at a place may change before nothing does. It is a few
 * times at most, unless the files of a row contradict each other, which only
 * its own computer can sign. Without a most, a row could be made of such files
 * so that reading it never came to an end.
 */
const MOST_TURNS = 8;

/** Numbers that wait, the lowest first. */
class Waiting {
  readonly #numbers: number[] = [];

  #swap(one: number, other: number): boolean {
    const [low, high] = [this.#numbers[one], this.#numbers[other]];
    if (low === undefined || high === undefined || low <= high) return false;
    this.#numbers[one] = high;
    this.#numbers[other] = low;
    return true;
  }

  add(number: number): void {
    let at = this.#numbers.push(number) - 1;
    while (at > 0) {
      const above = (at - 1) >> 1;
      if (!this.#swap(above, at)) return;
      at = above;
    }
  }

  /** Takes out the lowest, unless it is higher than this. */
  next(most: number): number | undefined {
    const [lowest] = this.#numbers;
    if (lowest === undefined || lowest > most) return undefined;
    const last = this.#numbers.pop();
    if (last === undefined || this.#numbers.length === 0) return lowest;
    this.#numbers[0] = last;
    for (let at = 0; ;) {
      const [left, right] = [2 * at + 1, 2 * at + 2];
      const lower = (this.#numbers[right] ?? Infinity) < (this.#numbers[left] ?? Infinity);
      const below = lower ? right : left;
      if (!this.#swap(at, below)) return lowest;
      at = below;
    }
  }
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
  /** Places to look at, or one digest that is new at a place. */
  readonly #queue: Array<readonly [Walk, number, string?]> = [];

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
        gone: new Map(),
        keyFiles: new Map(),
        endKeys: new Map(),
        due: new Set(),
        turns: new Map(),
        later: new Waiting(),
      };
      this.#walks.set(row.row, walk);
      if (reach.kind !== "reading") {
        this.#look(walk, reach.to.number);
        this.#names(walk, reach.to.keys, true);
      }
      for (const places of [this.#told.digests, this.#told.doubtful, this.#told.deleted]) {
        for (const number of places.get(row.row)?.keys() ?? []) this.#look(walk, number);
      }
      for (const number of this.#told.doubtful.get(row.row)?.keys() ?? []) walk.later.add(number);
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
        const gone = goneFrom(this.#told.deleted.get(row.row), whole.counts);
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
        missing: this.#missing(row, counts, walk.gone.keys(), walk.most),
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

  /** One digest is new at a place, so nothing else there has to be looked at again. */
  #hear(walk: Walk, number: number, digest: string): void {
    if (number > 0 && number <= walk.most) this.#queue.push([walk, number, digest]);
  }

  #settle(): void {
    for (let next = 0; next < this.#queue.length; next += 1) {
      const [walk, number, digest] = this.#queue[next] ?? [];
      if (walk === undefined || number === undefined) continue;
      if (digest === undefined) this.#place(walk, number);
      else this.#one(walk, number, digest);
    }
    this.#queue.length = 0;
  }

  /** The one file that can stand at a place, where the end of the row or the file after it says so. */
  #fixed({ counts, endKeys, gone, reach }: Walk, number: number): string | undefined {
    if (reach.kind !== "whole" && reach.kind !== "reading" && reach.to.number === number) {
      return reach.to.digest;
    }
    const named = endKeys.get(number) ?? counts.get(number + 1)?.previous;
    const after = gone.get(number + 1);
    const [before] = after?.isFixed === true ? after.before : [];
    return named ?? before;
  }

  /**
   * Whether somebody whose word is enough had read this file, in a row with no
   * end. Whatever else comes to light of the row then takes nothing from that.
   */
  #wasRead({ reach, row }: Walk, number: number, digest: string): boolean {
    return (
      reach.kind === "reading" && this.#told.digests.get(row.row)?.get(number)?.has(digest) === true
    );
  }

  /** Whether a file stands at a place, when it is there. */
  #stands(walk: Walk, number: number, digest: string, fixed = this.#fixed(walk, number)): boolean {
    if (fixed === undefined) return this.#mayStand(walk, number, digest);
    return digest === fixed || this.#wasRead(walk, number, digest);
  }

  /** Whether a file may stand at a place where nothing says for certain which one does. */
  #mayStand({ gone, keyFiles, reach, row }: Walk, number: number, digest: string): boolean {
    if (keyFiles.get(number)?.has(digest) === true) return true;
    if (gone.get(number + 1)?.before.has(digest) === true) return true;
    const { digests, doubtful, furthest } = this.#told;
    if (digests.get(row.row)?.get(number)?.has(digest) === true) return true;
    if (doubtful.get(row.row)?.get(number)?.has(digest) !== true) return false;
    return reach.kind !== "reading" || number <= (furthest.get(row.row) ?? 0);
  }

  #one(walk: Walk, number: number, digest: string): void {
    const { counts, gone, row } = walk;
    if (counts.has(number)) return;
    if (!this.#stands(walk, number, digest)) return;
    const there = gone.get(number);
    const before = this.#told.deleted.get(row.row)?.get(number)?.get(digest);
    const isHere = row.files.get(number)?.digest === digest;
    if (isHere) this.#look(walk, number);
    if (isHere || before === undefined || there?.before.has(before) === true) return;
    if (there === undefined || there.isFixed) {
      this.#look(walk, number);
      return;
    }
    there.before.add(before);
    this.#hear(walk, number - 1, before);
  }

  /** What notes say came before a place, of the files that can stand there. */
  #gone(walk: Walk, number: number, fixed: string | undefined): Gone {
    const files = this.#told.deleted.get(walk.row.row)?.get(number);
    if (files === undefined || walk.keyFiles.has(number) || walk.endKeys.has(number)) {
      return { before: new Set(), isFixed: false };
    }
    const standing = [...files].filter(([digest]) => this.#stands(walk, number, digest, fixed));
    const before = new Set(standing.map(([, previous]) => previous));
    // Of others that somebody says were read there, nobody knows whether they ever were.
    return { before, isFixed: before.size === 1 && files.has(fixed ?? "") };
  }

  /** Whether the file at a place stands, or was deleted, or neither. The one before may follow. */
  #place(walk: Walk, number: number): void {
    const { counts, due, gone, row, speaker, turns } = walk;
    due.delete(number);
    const turn = (turns.get(number) ?? 0) + 1;
    if (turn > MOST_TURNS) return;
    const fixed = this.#fixed(walk, number);
    const file = row.files.get(number);
    const stands = file !== undefined && this.#stands(walk, number, file.digest, fixed);
    const had = gone.get(number);
    const hadFile = counts.has(number);
    if (stands && hadFile) return;
    const { before, isFixed } = this.#gone(walk, number, fixed);
    const isSame =
      had === undefined
        ? before.size === 0
        : had.isFixed === isFixed &&
          had.before.size === before.size &&
          [...before].every((each) => had.before.has(each));
    if (!stands && !hadFile && isSame) return;
    turns.set(number, turn);
    counts.delete(number);
    gone.delete(number);
    this.#look(walk, number - 1);
    // Whatever would be there next would not be there for long.
    if (turn === MOST_TURNS) return;
    if (!stands) {
      if (before.size > 0) gone.set(number, { before, isFixed });
      return;
    }
    counts.set(number, file);
    const { holds } = file;
    if (holds.kind === "keys" && holds.keys.previousKeys.number < number) {
      this.#names(walk, holds.keys.previousKeys, walk.endKeys.get(number) === file.digest);
    }
    this.#tell(speaker, file);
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
      this.#hear(walk, number, digest);
      if (!isSure) walk.later.add(number);
    }
    if (!isSure || number <= (furthest.get(row) ?? 0)) return;
    furthest.set(row, number);
    if (walk === undefined) return;
    for (let each = walk.later.next(number); each !== undefined; each = walk.later.next(number)) {
      this.#look(walk, each);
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
    for (const { digest, number, previous, row } of holds.gone) {
      const numbers = deleted.get(row) ?? new Map<number, Map<string, string>>();
      deleted.set(row, numbers);
      const files = numbers.get(number) ?? new Map<string, string>();
      numbers.set(number, files);
      if (files.has(digest)) continue;
      files.set(digest, previous);
      const walk = this.#walks.get(row);
      if (walk !== undefined) this.#hear(walk, number, digest);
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

/**
 * Where files of a whole row were deleted. Where the one after a place is known,
 * only a note of the very file that it names shows that: a note of any other
 * would pass off a loss as something that the person wished for.
 */
function goneFrom(
  notes: ReadonlyMap<number, ReadonlyMap<string, string>> | undefined,
  counts: ReadonlyArray<LibraryFile>,
): ReadonlySet<number> {
  const gone = new Set<number>();
  if (notes === undefined) return gone;
  const named = new Map(counts.map(({ number, previous }) => [number - 1, previous]));
  const keyFiles = new Set(
    counts.flatMap(({ holds }) => (holds.kind === "keys" ? [holds.keys.previousKeys.number] : [])),
  );
  for (const [number, files] of [...notes].sort(([one], [other]) => other - one)) {
    const digest = named.get(number);
    if (keyFiles.has(number) || (digest !== undefined && !files.has(digest))) continue;
    gone.add(number);
    const previous = files.get(digest ?? "");
    if (previous !== undefined && !named.has(number - 1)) named.set(number - 1, previous);
  }
  return gone;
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
