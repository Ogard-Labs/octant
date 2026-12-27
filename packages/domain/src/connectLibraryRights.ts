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
  /** Every list of the account in the order that they last stood, so the one that stands comes last. */
  readonly lists: ReadonlyArray<LibraryList>;
  readonly rows: ReadonlyArray<LibraryRowFacts>;
}

/** The rows that a computer has a right to by this acceptance. */
export function libraryRightsOf(facts: Facts, entry: string): ReadonlySet<string> {
  return new Rights(facts).of(entry, Infinity);
}

class Rights {
  readonly #accepted: ReadonlyArray<LibraryAcceptance>;
  readonly #at: ReadonlyMap<string, number>;
  readonly #rows: ReadonlyArray<LibraryRowFacts>;
  readonly #byEntry = new Map<string, LibraryRowFacts[]>();
  readonly #givenTo = new Map<string, Array<{ readonly row: LibraryRowFacts; at: number }>>();
  readonly #found = new Map<string, ReadonlySet<string>>();

  constructor({ lists, rows }: Facts) {
    this.#accepted = lists.flatMap(({ computers }) => [...computers.values()]);
    this.#at = new Map(this.#accepted.map(({ entry }, at) => [entry, at]));
    this.#rows = rows;
    for (const row of rows) {
      const own = this.#byEntry.get(row.entry);
      if (own === undefined) this.#byEntry.set(row.entry, [row]);
      else own.push(row);
      for (const [entry, at] of row.gives) {
        const given = this.#givenTo.get(entry);
        if (given === undefined) this.#givenTo.set(entry, [{ row, at }]);
        else given.push({ row, at });
      }
    }
  }

  /** By what had come before `until`. A code is asked about by less and less, so this ends. */
  of(entry: string, until: number): ReadonlySet<string> {
    const known = `${entry} ${String(until)}`;
    const had = this.#found.get(known);
    if (had !== undefined) return had;
    const rights = new Set<string>();
    const seen = new Set<string>();
    const next = [entry];
    for (let each = next.pop(); each !== undefined; each = next.pop()) {
      if (seen.has(each)) continue;
      seen.add(each);
      const { acceptances, wasTakenOff } = this.#sameComputer(each);
      next.push(...acceptances);
      for (const { begunWith, row } of this.#byEntry.get(each) ?? []) {
        rights.add(row);
        // Whoever has a computer that was taken off may have found the code too.
        if (begunWith === undefined || begunWith.at >= until || wasTakenOff) continue;
        for (const opened of this.#openedBy(begunWith.code, begunWith.at)) rights.add(opened);
      }
      for (const { at, row } of this.#givenTo.get(each) ?? []) {
        if (at >= until) continue;
        rights.add(row.row);
        next.push(row.entry);
      }
    }
    this.#found.set(known, rights);
    return rights;
  }

  /** The other times that this computer was in, back to where another took it off. */
  #sameComputer(entry: string): {
    readonly acceptances: ReadonlyArray<string>;
    readonly wasTakenOff: boolean;
  } {
    const at = this.#at.get(entry);
    const member = at === undefined ? undefined : this.#accepted[at]?.member;
    const acceptances: string[] = [];
    for (let before = (at ?? 0) - 1; before >= 0; before -= 1) {
      const earlier = this.#accepted[before];
      if (earlier === undefined || earlier.member !== member) continue;
      const { entry: its, off } = earlier;
      if (off !== undefined && off.by !== its) return { acceptances, wasTakenOff: true };
      acceptances.push(its);
    }
    return { acceptances, wasTakenOff: false };
  }

  /**
   * What a recovery code opened when it signed: the rows of the computer that
   * made it, and of each that sealed its keys to it and has a right to the row
   * it was made in. Anybody can write a code's name, so nobody else's word
   * counts, neither to open more nor to end it.
   */
  #openedBy(code: string, at: number): ReadonlySet<string> {
    const made = this.#rows.filter(({ codesMade }) => (codesMade.get(code) ?? Infinity) < at);
    const mayReach = (entry: string) => {
      const rights = this.of(entry, at);
      return made.some(({ row }) => rights.has(row));
    };
    const isEnded = this.#rows.some(
      ({ codesEnded, entry }) => (codesEnded.get(code) ?? Infinity) < at && mayReach(entry),
    );
    const opened = new Set<string>();
    if (made.length === 0 || isEnded) return opened;
    for (const { codesGiven, entry } of this.#rows) {
      if ((codesGiven.get(code) ?? Infinity) >= at || !mayReach(entry)) continue;
      for (const row of this.of(entry, at)) opened.add(row);
    }
    return opened;
  }
}
