// What this computer keeps of the artifacts that one account shares with other
// people: each book as far as it was read, the versions as they came, locked,
// what those show, and the keys, locked by its vault. Nothing here decides
// what counts. docs/design/connect-shared-artifacts.md, "What a computer
// keeps", owns the rules.

import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { SharedBook } from "@octant/domain/connect-shared-book";
import { openSqlite, type SqliteConnection } from "../../persistence/sqlitePort";
import { ConnectKept } from "../connectKept";

/** Somebody signed that this computer is out of a share. */
export interface SharedEnd {
  /**
   * Its owner closed it or let this person go, the person left, or another of
   * the person's computers took out this one alone.
   */
  readonly how: "closed" | "ended" | "left" | "computer";
  /** When this computer heard of it. */
  readonly at: string;
  /** The card that signed it. */
  readonly by: string;
  /** The book as it stood before that, for as long as it still says who somebody is. */
  readonly before?: SharedBook;
}

/** The artifact of this person's own that a share is of, where that is in a thread here. */
export interface SharedHomeKept {
  readonly canvasId: string;
  /**
   * Something came to it, and is still to be put together with what was made
   * here meanwhile: that version, and the one that both were made from.
   */
  readonly due?: { readonly base: string; readonly second: string };
  /** What the last two that were put together left for the person to look at. */
  readonly both?: SharedBoth;
}

/** Two versions that were made at once, and what became of the second. */
export interface SharedBoth {
  readonly versionId: string;
  /** Blocks that stand twice now, or have a paragraph that does. */
  readonly twice: ReadonlyArray<string>;
  /** Blocks whose change is not in it. */
  readonly aside: ReadonlyArray<string>;
  /** Nothing of the second is in it. */
  readonly isAside?: true;
}

export interface KeptShare {
  readonly book: SharedBook;
  /** What each key shows of itself, by its number, while something is locked with it. */
  readonly keys: Readonly<Record<number, string>>;
  /** The earlier ones, locked with the present one. */
  readonly ring?: string;
  /** The digest of the answer that this computer was let in by. */
  readonly answer?: string;
  /** Something other than the service's word says that this is the right book. */
  readonly isMet?: true;
  readonly end?: SharedEnd;
  /** Of those that this person may know by them, as the service says it. */
  readonly addresses?: Readonly<Record<number, string>>;
  /** The numbers of those whose computers sealed something else than the key that the book means. */
  readonly sealedWrong?: ReadonlyArray<number>;
  readonly home?: SharedHomeKept;
}

const SCHEMA = `
  PRAGMA synchronous = FULL;
  CREATE TABLE IF NOT EXISTS shares (share TEXT PRIMARY KEY, kept TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS texts (
    share TEXT NOT NULL,
    digest TEXT NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (share, digest)
  ) STRICT;
`;

export class SharedStore {
  readonly #folder: string;
  readonly #database: SqliteConnection;
  readonly #shares: Map<string, KeptShare>;
  /** What goes on between runs, each by a name of its own, and keys. */
  readonly kept: ConnectKept;

  constructor(folder: string) {
    this.#folder = folder;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.#database = openSqlite(join(folder, "shares.sqlite"));
    this.#database.exec(SCHEMA);
    this.kept = new ConnectKept(this.#database);
    const rows = this.#database.prepare("SELECT share, kept FROM shares").all() as ReadonlyArray<{
      readonly share: string;
      readonly kept: string;
    }>;
    this.#shares = new Map(rows.map(({ kept, share }) => [share, JSON.parse(kept)]));
  }

  close(): void {
    this.#database.close();
  }

  /** All of it or none, also when this computer stops in between. */
  together<A>(body: () => A): A {
    return this.#database.transaction(body)();
  }

  // Shares.

  get shares(): ReadonlyMap<string, KeptShare> {
    return this.#shares;
  }

  put(kept: KeptShare): void {
    const { share } = kept.book;
    this.#database
      .prepare("INSERT INTO shares VALUES (?, ?) ON CONFLICT DO UPDATE SET kept = excluded.kept")
      .run(share, JSON.stringify(kept));
    this.#shares.set(share, kept);
  }

  /** Nothing is left of it here. */
  forget(share: string): void {
    this.together(() => {
      this.#database.prepare("DELETE FROM shares WHERE share = ?").run(share);
      this.empty(share);
    });
    this.#shares.delete(share);
  }

  /** The files and the keys go, but for the pieces in `except`, which something that stays shows. */
  empty(share: string, except: ReadonlySet<string> = new Set()): void {
    this.keepTexts(share, new Set());
    this.kept.forgetSecrets(sharedKeysAt(share));
    this.kept.forgetSecrets(sharedBringsAt(share));
    this.#dropShown(share, except);
  }

  // The versions, each as its locked file came.

  text(share: string, digest: string): Buffer | undefined {
    const found = this.#database
      .prepare("SELECT data FROM texts WHERE share = ? AND digest = ?")
      .get(share, digest) as { readonly data: Uint8Array } | undefined;
    return found === undefined ? undefined : Buffer.from(found.data);
  }

  hasText(share: string, digest: string): boolean {
    return (
      this.#database
        .prepare("SELECT 1 FROM texts WHERE share = ? AND digest = ?")
        .get(share, digest) !== undefined
    );
  }

  putText(share: string, digest: string, data: Uint8Array): void {
    this.#database
      .prepare("INSERT INTO texts VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
      .run(share, digest, data);
  }

  /** The others go. */
  keepTexts(share: string, digests: ReadonlySet<string>): void {
    const rows = this.#database
      .prepare("SELECT digest FROM texts WHERE share = ?")
      .all(share) as ReadonlyArray<{ readonly digest: string }>;
    for (const { digest } of rows) {
      if (digests.has(digest)) continue;
      this.#database.prepare("DELETE FROM texts WHERE share = ? AND digest = ?").run(share, digest);
    }
  }

  // What versions show: each piece as its locked file came.

  #shownIn(share: string): string {
    return join(this.#folder, "shown", share);
  }

  /** The names of the files that are here, each by its digest. */
  #shown(share: string): ReadonlyArray<string> {
    try {
      return readdirSync(this.#shownIn(share));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  #dropShown(share: string, except: ReadonlySet<string>): void {
    const folder = this.#shownIn(share);
    if (except.size === 0) return rmSync(folder, { recursive: true, force: true });
    for (const digest of this.#shown(share)) {
      if (!except.has(digest)) rmSync(join(folder, digest), { force: true });
    }
  }
}

/** What a key of a share is called among the secrets: the start of it, and its number. */
export const sharedKeysAt = (share: string): string => `key/${share}/`;
export const sharedKeyName = (share: string, number: number): string =>
  `${sharedKeysAt(share)}${String(number)}`;
/** What this computer sends of the things that versions show, until an entry names it. */
export const sharedBringsAt = (share: string): string => `bring/${share}/`;
