// Which rows of an artifact library a computer has a right to at the service
// that keeps them: to hand back what a restore lost, and to drop. It is worked
// out from what the service can read, the signed lists and the key files, and
// opens nothing. docs/design/connect-artifact-library.md, "Who may do what",
// owns the rules.

import type { LibraryAcceptance, LibraryList } from "./connectLibraryRows";

/** What the service noted of a row's key files. Each thing stands by when the first one came. */
export interface LibraryRowFacts {
  readonly row: string;
  /** The acceptance of the computer whose row it is. */
  readonly entry: string;
  /** Whom it gave its keys to, by acceptance. */
  readonly gives: ReadonlyMap<string, number>;
  /** Recovery codes that were made in it, that signed the file themselves. */
  readonly codesMade: ReadonlyMap<string, number>;
  /** Codes that it sealed its keys to. */
  readonly codesGiven: ReadonlyMap<string, number>;
  /** Codes that it says were replaced, or at hand on a computer that is off. */
  readonly codesEnded: ReadonlyMap<string, number>;
  /** The code that signed its first key file, which is how a computer that recovered begins. */
  readonly begunWith?: { readonly code: string; readonly at: number };
}

interface Facts {
  /** The lists that count in the order that they last stood, so the one that stands comes last. */
  readonly lists: ReadonlyArray<LibraryList>;
  readonly rows: ReadonlyArray<LibraryRowFacts>;
}

/**
 * The lists that say anything of who has a right to what. Where an earlier one
 * was put back in the place of another, that other was nothing of the person's:
 * somebody in their mail may have started it, let their computers in on it and
 * taken them off again. `begun` names all in the order they first came.
 */
export function libraryListsThatCount<List extends Pick<LibraryList, "id">>(
  lists: ReadonlyArray<List>,
  begun: ReadonlyArray<string>,
): ReadonlyArray<List> {
  const at = new Map(begun.map((id, index) => [id, index]));
  const counts: List[] = [];
  let earliest = Infinity;
  for (const list of lists.toReversed()) {
    const its = at.get(list.id) ?? Infinity;
    if (its > earliest) continue;
    earliest = its;
    counts.push(list);
  }
  return counts.reverse();
}

/** The rows that a computer has a right to by this acceptance. */
export function libraryRightsOf(facts: Facts, entry: string): ReadonlySet<string> {
  return new Rights(facts).of([entry], Infinity);
}

/**
 * Follows who gave what to whom, in one pass for each question and two for
 * each code, so what an account has there cannot make it take long.
 */
class Rights {
  readonly #rows: ReadonlyArray<LibraryRowFacts>;
  readonly #byEntry = new Map<string, LibraryRowFacts[]>();
  /** Whoever gave this one its keys, and when. */
  readonly #giversOf = new Map<string, Array<{ readonly giver: string; readonly at: number }>>();
  /** The time that the same computer was in before this, and after it, where nobody took it off. */
  readonly #before = new Map<string, string>();
  readonly #after = new Map<string, string>();
  /** Those of a computer that another took off some time before. */
  readonly #wasTakenOff = new Set<string>();
  readonly #opened = new Map<LibraryRowFacts, ReadonlySet<string>>();

  constructor({ lists, rows }: Facts) {
    this.#rows = rows;
    const last = new Map<string, LibraryAcceptance>();
    for (const accepted of lists.flatMap(({ computers }) => [...computers.values()])) {
      const { entry, member } = accepted;
      const earlier = last.get(member);
      last.set(member, accepted);
      if (earlier === undefined) continue;
      const { entry: its, off } = earlier;
      const isTakenOff = off !== undefined && off.by !== its;
      if (isTakenOff || this.#wasTakenOff.has(its)) this.#wasTakenOff.add(entry);
      if (isTakenOff) continue;
      this.#before.set(entry, its);
      this.#after.set(its, entry);
    }
    for (const row of rows) {
      const own = this.#byEntry.get(row.entry);
      if (own === undefined) this.#byEntry.set(row.entry, [row]);
      else own.push(row);
      for (const [entry, at] of row.gives) {
        const givers = this.#giversOf.get(entry);
        if (givers === undefined) this.#giversOf.set(entry, [{ giver: row.entry, at }]);
        else givers.push({ giver: row.entry, at });
      }
    }
  }

  /** What any of these has a right to, by what had come before `until`. */
  of(entries: ReadonlyArray<string>, until: number): ReadonlySet<string> {
    const rights = new Set<string>();
    for (const each of reachedFrom(entries, (entry) => this.#leadsTo(entry, until))) {
      for (const row of this.#byEntry.get(each) ?? []) {
        rights.add(row.row);
        for (const opened of this.#openedBy(row, until)) rights.add(opened);
      }
    }
    return rights;
  }

  *#leadsTo(entry: string, until: number): Iterable<string> {
    const before = this.#before.get(entry);
    if (before !== undefined) yield before;
    for (const { at, giver } of this.#giversOf.get(entry) ?? []) if (at < until) yield giver;
  }

  /** The same asked the other way round: whoever has a right to one of these rows. */
  #withRightTo(rows: ReadonlySet<string>, until: number): ReadonlySet<string> {
    const first = this.#rows.filter((row) => {
      if (rows.has(row.row)) return true;
      return [...this.#openedBy(row, until)].some((opened) => rows.has(opened));
    });
    return reachedFrom(
      first.map(({ entry }) => entry),
      (entry) => this.#leadsFrom(entry, until),
    );
  }

  *#leadsFrom(entry: string, until: number): Iterable<string> {
    const after = this.#after.get(entry);
    if (after !== undefined) yield after;
    for (const { gives } of this.#byEntry.get(entry) ?? []) {
      for (const [given, at] of gives) if (at < until) yield given;
    }
  }

  /**
   * What the recovery code opened that a row began with: the rows of the
   * computer that made it, and of each that sealed its keys to it and has a
   * right to the row it was made in. Anybody can write a code's name, so
   * nobody else's word counts, neither to open more nor to end it.
   */
  #openedBy(row: LibraryRowFacts, until: number): ReadonlySet<string> {
    const { begunWith, entry } = row;
    // Whoever has a computer that was taken off may have found the code too.
    if (begunWith === undefined || begunWith.at >= until || this.#wasTakenOff.has(entry)) {
      return NOTHING;
    }
    const known = this.#opened.get(row);
    if (known !== undefined) return known;
    // Only by what had come before it was used, so this asks about less and less, and ends.
    const { at, code } = begunWith;
    const isBefore = (when: number | undefined) => when !== undefined && when < at;
    const made = this.#rows.filter(({ codesMade }) => isBefore(codesMade.get(code)));
    let opened = NOTHING;
    if (made.length > 0) {
      const heard = this.#withRightTo(new Set(made.map((each) => each.row)), at);
      const saying = this.#rows.filter((each) => heard.has(each.entry));
      const isEnded = saying.some(({ codesEnded }) => isBefore(codesEnded.get(code)));
      const givers = saying.filter(({ codesGiven }) => isBefore(codesGiven.get(code)));
      if (!isEnded) {
        opened = this.of(
          givers.map((giver) => giver.entry),
          at,
        );
      }
    }
    this.#opened.set(row, opened);
    return opened;
  }
}

const NOTHING: ReadonlySet<string> = new Set();

/** These and all that they lead to, each once. */
function reachedFrom(
  first: ReadonlyArray<string>,
  leadsTo: (each: string) => Iterable<string>,
): ReadonlySet<string> {
  // A set is gone through in the order that things came in, also those that come meanwhile.
  const reached = new Set(first);
  for (const each of reached) for (const next of leadsTo(each)) reached.add(next);
  return reached;
}
