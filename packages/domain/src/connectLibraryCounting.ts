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
  libraryStretchesOf,
  type LibraryExtent,
  type LibraryFile,
  type LibraryGap,
  type LibraryList,
  type LibraryPoint,
  type LibraryReach,
  type LibraryRow,
  type LibraryRowStanding,
  type LibraryStretch,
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
  /** Those of them that came before a file which is known to have been there. No other stands then. */
  readonly named: Set<string>;
}

/** A row that stopped, on the way back from the last place that is known. */
interface Walk {
  readonly row: LibraryRow;
  readonly reach: LibraryReach;
  readonly speaker: Speaker;
  /** Nothing past this counts. */
  readonly most: number;
  /** What the end of the row names, or what this computer had come to. No other file stands there. */
  readonly certain: ReadonlyMap<number, string>;
  readonly counts: Map<number, LibraryFile>;
  readonly gone: Map<number, Gone>;
  /** Its key files, by what the row says itself. */
  readonly keyFiles: Map<number, Set<string>>;
  /**
   * Those that the end of the row leads back to, or that somebody whose word is
   * enough had read, and each of them the one before it.
   */
  readonly sureKeys: Map<number, Set<string>>;
  /** Key files that the end of the row leads past, so whoever signed them did that later. */
  readonly passedOver: ReadonlySet<string>;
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
      const stretches = reach.kind === "reading" ? [] : libraryStretchesOf(reach.to);
      // What one says of itself when it goes takes nothing from what others had read.
      const fixed = reach.kind === "left" ? [] : stretches;
      const { passedOver, sureKeys } = keyFilesFrom(row, fixed);
      const walk: Walk = {
        row,
        reach,
        speaker: speakerOf(row, false),
        most: reach.kind === "reading" ? Infinity : reach.to.number,
        certain: new Map(
          fixed
            .flatMap(({ keys, ...point }) => [keys, point])
            .map(({ digest, number }) => [number, digest]),
        ),
        counts: new Map(),
        gone: new Map(),
        keyFiles: new Map(),
        sureKeys,
        passedOver,
        due: new Set(),
        turns: new Map(),
        later: new Waiting(),
      };
      this.#walks.set(row.row, walk);
      for (const { keys, number } of stretches) {
        this.#look(walk, number);
        this.#names(walk, keys, true);
      }
      for (const number of sureKeys.keys()) this.#look(walk, number);
      for (const places of [this.#told.digests, this.#told.doubtful, this.#told.deleted]) {
        for (const number of places.get(row.row)?.keys() ?? []) this.#look(walk, number);
      }
      for (const number of this.#told.doubtful.get(row.row)?.keys() ?? []) walk.later.add(number);
    }
    this.#settle();
    const itself: Speaker = { row: "", isSure: true, isHeard: true };
    for (const [row, come] of read) {
      for (const { digest, keys, number } of libraryStretchesOf(come)) {
        this.#says(itself, { row, digest, number });
        this.#says(itself, { row, ...keys });
      }
    }
    for (const row of rows) {
      if (reaches.get(row.row)?.kind !== "whole") continue;
      const { copied, counts } = wholeRow(row, list, read.get(row.row));
      const speaker = speakerOf(row, true);
      for (const file of counts) this.#tell(speaker, file);
      standing.set(row.row, {
        reach: { kind: "whole" },
        counts,
        breaks: new Set(),
        beforeDeleted: new Set(),
        copied,
        missing: [],
        ahead: aheadOf(counts, lists),
      });
    }
    this.#settle();
    for (const row of rows) {
      const notes = this.#told.deleted.get(row.row);
      const whole = standing.get(row.row);
      if (whole !== undefined) {
        const missing = whole.copied ? [] : this.#missing(row, { counts: whole.counts });
        standing.set(row.row, { ...whole, ...breaksOf(whole.counts, notes), missing });
        continue;
      }
      const walk = this.#walks.get(row.row);
      if (walk === undefined) continue;
      const { certain, most, reach, sureKeys } = walk;
      const counts = [...walk.counts.values()].sort((one, other) => one.number - other.number);
      const { beforeDeleted, breaks } = breaksOf(counts, notes);
      standing.set(row.row, {
        reach:
          reach.kind === "reading"
            ? { kind: "reading", to: libraryExtentOf(counts, breaks) }
            : reach,
        counts,
        breaks,
        beforeDeleted,
        missing: this.#missing(row, { counts, certain, most, ...(isEnded(walk) && { sureKeys }) }),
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

  /**
   * Whether the end of the row or one after a place fixes that this file was
   * there, or without one to ask for, that any was. The digest of each file
   * covers the one before it, so no word of anybody is as good.
   */
  #isFixed({ certain, counts, gone }: Walk, number: number, digest?: string): boolean {
    const sure = certain.get(number);
    if (sure !== undefined) return digest === undefined || digest === sure;
    const after = counts.get(number + 1)?.previous;
    const named = gone.get(number + 1)?.named;
    if (digest === undefined) return after !== undefined || (named?.size ?? 0) > 0;
    return digest === after || named?.has(digest) === true;
  }

  /**
   * Whether a file was there for certain, so that what came before it is too.
   * In a row that nobody ended, what somebody had read whose word is enough was
   * there, whatever else comes to light.
   */
  #isCertain(walk: Walk, number: number, digest: string): boolean {
    if (this.#isFixed(walk, number, digest)) return true;
    return !isEnded(walk) && this.#wasRead(walk, number, digest);
  }

  #wasRead({ row }: Walk, number: number, digest: string): boolean {
    return this.#told.digests.get(row.row)?.get(number)?.has(digest) === true;
  }

  /**
   * Whether a file stands at a place, when it is there. A key file names the one
   * before it, but may name whatever its computer likes. So that adds what it
   * names, and takes nothing from another but that one is no key file of the row.
   */
  #stands(walk: Walk, number: number, digest: string): boolean {
    if (this.#isCertain(walk, number, digest)) return true;
    if (walk.certain.has(number)) return false;
    if (walk.sureKeys.get(number)?.has(digest) === true) return true;
    if (walk.passedOver.has(digest) || this.#isFixed(walk, number)) return false;
    return this.#mayStand(walk, number, digest);
  }

  /** Whether a file may stand at a place where nothing says for certain which one does. */
  #mayStand(walk: Walk, number: number, digest: string): boolean {
    const { gone, keyFiles, reach, row } = walk;
    if (keyFiles.get(number)?.has(digest) === true) return true;
    if (gone.get(number + 1)?.before.has(digest) === true) return true;
    if (this.#wasRead(walk, number, digest)) return true;
    const { doubtful, furthest } = this.#told;
    if (doubtful.get(row.row)?.get(number)?.has(digest) !== true) return false;
    return reach.kind !== "reading" || number <= (furthest.get(row.row) ?? 0);
  }

  #one(walk: Walk, number: number, digest: string): void {
    const { counts, gone, row } = walk;
    const file = counts.get(number);
    if (file !== undefined) {
      if (file.digest === digest) this.#leads(walk, file);
      return;
    }
    if (!this.#stands(walk, number, digest)) return;
    if (row.files.get(number)?.digest === digest) {
      this.#look(walk, number);
      return;
    }
    const there = gone.get(number);
    const before = this.#told.deleted.get(row.row)?.get(number)?.get(digest);
    if (before === undefined) return;
    const isCertain = this.#isCertain(walk, number, digest);
    // What stood before that place by some other word may not stand any more.
    if (there === undefined || (isCertain && there.named.size === 0)) {
      this.#look(walk, number);
      return;
    }
    if (there.before.has(before) && (!isCertain || there.named.has(before))) return;
    // One more takes nothing from the others, so it is no change of what is there.
    there.before.add(before);
    if (isCertain) there.named.add(before);
    this.#hear(walk, number - 1, before);
  }

  /** What notes say came before a place, of the files that can stand there. */
  #gone(walk: Walk, number: number): Gone {
    const all: Gone = { before: new Set(), named: new Set() };
    for (const [digest, before] of this.#told.deleted.get(walk.row.row)?.get(number) ?? []) {
      if (!this.#stands(walk, number, digest)) continue;
      all.before.add(before);
      if (this.#isCertain(walk, number, digest)) all.named.add(before);
    }
    return all;
  }

  /** Whether the file at a place stands, or was deleted, or neither. The one before may follow. */
  #place(walk: Walk, number: number): void {
    const { counts, due, gone, row, speaker, turns } = walk;
    due.delete(number);
    const turn = (turns.get(number) ?? 0) + 1;
    if (turn > MOST_TURNS) return;
    const file = row.files.get(number);
    const stands = file !== undefined && this.#stands(walk, number, file.digest);
    const had = gone.get(number);
    const hadFile = counts.has(number);
    if (stands && hadFile) return;
    const now = this.#gone(walk, number);
    const isSame = isAsMany(now.before, had?.before) && isAsMany(now.named, had?.named);
    if (!stands && !hadFile && isSame) return;
    turns.set(number, turn);
    counts.delete(number);
    gone.delete(number);
    this.#look(walk, number - 1);
    // Whatever would be there next would not be there for long.
    if (turn === MOST_TURNS) return;
    if (!stands) {
      if (now.before.size > 0) gone.set(number, now);
      return;
    }
    counts.set(number, file);
    this.#leads(walk, file);
    this.#tell(speaker, file);
  }

  /** A key file that counts names the one before it, past files that do not open. */
  #leads(walk: Walk, { digest, holds, number }: LibraryFile): void {
    if (holds.kind !== "keys") return;
    // Which ones the end of a row leads back to was clear before.
    const isSure =
      !isEnded(walk) &&
      (walk.sureKeys.get(number)?.has(digest) === true || this.#wasRead(walk, number, digest));
    this.#names(walk, holds.keys.previousKeys, isSure);
  }

  #names(walk: Walk, { digest, number }: LibraryPoint, isSure: boolean): void {
    const keyFiles = isSure ? walk.sureKeys : walk.keyFiles;
    const had = keyFiles.get(number) ?? new Set();
    if (number === 0 || had.has(digest)) return;
    keyFiles.set(number, had.add(digest));
    this.#look(walk, number);
    // One that counted before it was sure is sure now, and so is what it names.
    this.#hear(walk, number, digest);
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

  /**
   * Where files of a row were deleted. Only a note of the very file that stood
   * there shows that: a note of any other would pass off a loss as something
   * that the person wished for. Before a file that is missing nobody can tell
   * which one that was, so nothing is said to be deleted there. Past the last one
   * that is here, it has to be every one that somebody had read. A key file is
   * never deleted, so a note of one says nothing.
   */
  #deletedIn(row: string, { certain, counts, sureKeys }: Counted): ReadonlySet<number> {
    const { deleted, digests, doubtful } = this.#told;
    const gone = new Set<number>();
    const keyFiles = keyFilesNamed(counts);
    const named = new Map<number, ReadonlySet<string>>();
    for (const { number, previous } of counts) named.set(number - 1, new Set([previous]));
    for (const [number, digest] of certain ?? []) named.set(number, new Set([digest]));
    const notes = [...(deleted.get(row) ?? [])].sort(([one], [other]) => other - one);
    const last = counts.at(-1)?.number ?? 0;
    for (const [number, files] of notes) {
      const read = number > last ? [digests, doubtful] : [];
      const were =
        named.get(number) ??
        new Set(read.flatMap((places) => [...(places.get(row)?.get(number) ?? [])]));
      const isKeyFile = (digest: string) =>
        keyFiles.get(number) === digest || sureKeys?.get(number)?.has(digest) === true;
      const before = [...were].flatMap((digest) =>
        isKeyFile(digest) ? [] : (files.get(digest) ?? []),
      );
      if (were.size === 0 || before.length < were.size) continue;
      gone.add(number);
      if (!named.has(number - 1)) named.set(number - 1, new Set(before));
    }
    return gone;
  }

  /** What is not there and was not deleted, up to the last that counts or that somebody waits for. */
  #missing({ row, shut }: LibraryRow, counted: Counted): ReadonlyArray<LibraryGap> {
    const { counts, most = Infinity } = counted;
    const gone = this.#deletedIn(row, counted);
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
 * Which key files the end of a row leads back to, each by the one after it, and
 * which that are here it leads past. An end names every key file that no later
 * one leads back to, as far as whoever set it had them. So one that says it comes
 * after something further back than the next of those leads to that one all the same.
 */
function keyFilesFrom(
  { files }: LibraryRow,
  stretches: ReadonlyArray<LibraryStretch>,
): Pick<Walk, "passedOver" | "sureKeys"> {
  const highestFirst = (one: LibraryPoint, other: LibraryPoint) => other.number - one.number;
  const ends = new Map(stretches.map(({ keys }) => [keys.number, keys]));
  const named = [...ends.values()].sort(highestFirst);
  const here = [...files.values()]
    .flatMap(({ digest, holds, number }) =>
      holds.kind === "keys" ? [{ number, digest, before: holds.keys.previousKeys }] : [],
    )
    .sort(highestFirst);
  const passedOver = new Set<string>();
  const sureKeys = new Map<number, Set<string>>();
  /** The next of those that are here, which come up once each. */
  let next = 0;
  for (const [index, end] of named.entries()) {
    const least = named[index + 1]?.number ?? 0;
    while ((here[next]?.number ?? 0) > end.number) next += 1;
    for (let point = end; point.number > least;) {
      sureKeys.set(point.number, new Set([point.digest]));
      const file = here[next];
      if (file?.number !== point.number) break;
      next += 1;
      if (file.digest !== point.digest) {
        passedOver.add(file.digest);
        break;
      }
      point = file.before;
      for (let past = here[next]; past !== undefined; past = here[next]) {
        if (past.number <= Math.max(point.number, least)) break;
        passedOver.add(past.digest);
        next += 1;
      }
    }
  }
  return { passedOver, sureKeys };
}

/** What counts of a row, first to last, once nothing new is said. */
interface Counted {
  readonly counts: ReadonlyArray<LibraryFile>;
  readonly certain?: Walk["certain"];
  readonly most?: number;
  readonly sureKeys?: ReadonlyMap<number, ReadonlySet<string>>;
}

/**
 * The key files that those which count name, each the one before it. One that
 * says it comes after something further back than a key file that is between
 * has it wrong, and names none.
 */
function keyFilesNamed(counts: ReadonlyArray<LibraryFile>): ReadonlyMap<number, string> {
  const named = new Map<number, string>();
  let least = 0;
  for (const { holds, number } of counts) {
    if (holds.kind !== "keys") continue;
    const { previousKeys } = holds.keys;
    if (previousKeys.number >= least) named.set(previousKeys.number, previousKeys.digest);
    least = number;
  }
  return named;
}

/** Whether two sets are the same, where nothing is as good as none. */
const isAsMany = (one: ReadonlySet<string>, other: ReadonlySet<string> = new Set()): boolean =>
  one.size === other.size && [...one].every((each) => other.has(each));

/** Whether the end of a row fixes what counts, so that no other word takes anything from it. */
const isEnded = ({ reach }: Walk): boolean => reach.kind === "end" || reach.kind === "waits";

/**
 * The files that count and that nothing after them leads back to: the one
 * between is missing, or the next one names another. Whoever says how far the
 * row goes names them too, or an end would take away what everybody had read.
 * So this goes by the same as a row that has an end does: by the file after a
 * place, through those that were deleted. A key file has to be named by the next
 * key file, or by an end or a reading that names the newest one, as somebody may
 * have no key to what is between.
 */
function breaksOf(
  counts: ReadonlyArray<LibraryFile>,
  notes: ReadonlyMap<number, ReadonlyMap<string, string>> | undefined,
): Pick<LibraryRowStanding, "beforeDeleted" | "breaks"> {
  const keyFiles = keyFilesNamed(counts);
  /** Which file stands before one, as far down as this place. */
  const before = (next: LibraryFile, to: number): string | undefined => {
    let digest: string | undefined = next.previous;
    for (let number = next.number - 1; number > to && digest !== undefined; number -= 1) {
      digest = notes?.get(number)?.get(digest);
    }
    return digest;
  };
  const breaks = new Set<number>();
  const beforeDeleted = new Set<number>();
  let next: LibraryFile | undefined;
  let isNewestNamed = true;
  for (const file of [...counts].reverse()) {
    const { digest, holds, number } = file;
    const isKeyFile = holds.kind === "keys";
    const isNamed = isKeyFile && (isNewestNamed || keyFiles.get(number) === digest);
    if (next !== undefined && !isNamed) {
      if (isKeyFile || before(next, number) !== digest) {
        breaks.add(number);
        isNewestNamed = true;
      } else if (next.number > number + 1) beforeDeleted.add(number);
    }
    next = file;
    if (isKeyFile) isNewestNamed = false;
  }
  return { beforeDeleted, breaks };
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
 * what follows one place mean that its writing key was copied. Nothing more is
 * taken from it then but what this computer had come to. Only the row's own
 * files can show that, never what a note says of one that is gone.
 */
function wholeRow(
  { files }: LibraryRow,
  list: LibraryList,
  read: LibraryExtent | undefined,
): { readonly counts: ReadonlyArray<LibraryFile>; readonly copied: boolean } {
  // What this computer had come to fixes what is before it, whatever it is handed
  // later. The key files lead on from there, past files that are not here.
  const isNamed = new Set<number>();
  const named = (read === undefined ? [] : libraryStretchesOf(read)).flatMap(
    ({ keys, ...to }): LibraryPoint[] => [to, keys],
  );
  for (const { digest, number } of named) {
    const file = files.get(number);
    if (file?.digest !== digest || isNamed.has(number)) continue;
    isNamed.add(number);
    if (file.holds.kind === "keys") named.push(file.holds.keys.previousKeys);
  }
  const isFixed = new Set<number>();
  const isSwapped = new Set<number>();
  for (const number of isNamed) {
    let after = files.get(number);
    for (; after !== undefined && !isFixed.has(after.number); after = files.get(after.number - 1)) {
      isFixed.add(after.number);
      const before = files.get(after.number - 1);
      // Its own computer may name two for one place. Neither takes anything from the other.
      if (before === undefined || before.digest === after.previous) continue;
      if (isNamed.has(before.number)) continue;
      isSwapped.add(before.number);
      break;
    }
  }
  const counts: LibraryFile[] = [];
  let copied = false;
  for (const file of [...files.values()].sort((one, other) => one.number - other.number)) {
    if (isSwapped.has(file.number)) continue;
    const { digest, number } = counts.at(-1) ?? { digest: LIBRARY_FIRST, number: 0 };
    copied ||=
      (file.number === number + 1 && file.previous !== digest) ||
      (file.list.id === list.id && libraryListPoint(list, file.list) === "other");
    if (!copied || isFixed.has(file.number)) counts.push(file);
  }
  return { counts, copied };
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
