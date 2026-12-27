import type { Database } from "bun:sqlite";
import type { ConnectLibraryOver } from "@octant/contracts/connect-library-store";
import type { LibraryRowFacts } from "@octant/domain/connect-library-rights";
import type { Clock } from "./limits.ts";
import type { LibraryDisk } from "./libraryDisk.ts";

export const LIBRARY_TABLES = `
  CREATE TABLE IF NOT EXISTS library_rows (
    row_id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    circle_id TEXT NOT NULL, entry TEXT NOT NULL, statement INTEGER NOT NULL,
    begun_at INTEGER NOT NULL, sent_at INTEGER NOT NULL,
    newest INTEGER NOT NULL DEFAULT 0, places INTEGER NOT NULL DEFAULT 0,
    files INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0,
    needed_files INTEGER NOT NULL DEFAULT 0, needed_bytes INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX IF NOT EXISTS library_rows_by_account ON library_rows(account_id);
  CREATE TABLE IF NOT EXISTS library_files (
    row_id TEXT NOT NULL REFERENCES library_rows(row_id) ON DELETE CASCADE,
    number INTEGER NOT NULL, kind TEXT NOT NULL, bytes INTEGER NOT NULL,
    by_own INTEGER NOT NULL, sent_at INTEGER NOT NULL,
    PRIMARY KEY (row_id, number)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS library_facts (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    row_id TEXT NOT NULL REFERENCES library_rows(row_id) ON DELETE CASCADE,
    kind TEXT NOT NULL, what TEXT NOT NULL,
    UNIQUE (row_id, kind, what)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS library_over (
    row_id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    entry TEXT, statement INTEGER, said TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS library_over_by_account ON library_over(account_id);
  CREATE TABLE IF NOT EXISTS library_orders (
    account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    asked_at INTEGER NOT NULL, due_at INTEGER NOT NULL
  ) STRICT;
`;

const LIBRARY_NAMES = [
  "library_rows",
  "library_files",
  "library_facts",
  "library_over",
  "library_orders",
] as const;

export const GB = 1_000_000_000;
export interface LibraryRules {
  /** Whether new versions are taken. */
  readonly takes: boolean;
  readonly eachBytes: number;
  readonly allBytes: number;
}
const RULES: LibraryRules = { takes: false, eachBytes: GB, allBytes: 10 * GB };

/** What a file is, as whoever sent it called it, and one that was dropped. */
export type LibraryFileKind = "keys" | "change" | "note" | "dropped";

export interface StoredLibraryRow {
  readonly row: string;
  readonly accountId: string;
  /** The signed list it was begun on, and the acceptance and number that its statement names. */
  readonly list: string;
  readonly entry: string;
  readonly statement: number;
  readonly begunAt: number;
  readonly sentAt: number;
  /** The furthest place that has or had a file, and how many have or had one. */
  readonly newest: number;
  readonly places: number;
}

export interface StoredLibraryFile {
  readonly number: number;
  readonly kind: LibraryFileKind;
  readonly bytes: number;
  /** Whether the row's own computer sent it, and not another that handed it back. */
  readonly byOwn: boolean;
  readonly sentAt: number;
}

export type LibraryFactKind = "gives" | "begun" | "made" | "given" | "ended";
export interface LibraryFact {
  readonly kind: LibraryFactKind;
  readonly what: string;
}

export interface LibrarySpace {
  readonly bytes: number;
  /** Those that are there, and the places of those that were. */
  readonly files: number;
  readonly places: number;
}

/**
 * Far more than the computers of one person ever say of each other. Past it
 * nothing more of that kind is kept, and then no recovery code gives a right,
 * since what is not kept may have been that the code stands no more.
 */
export const LIBRARY_MOST_FACTS = 50_000;
/** Rows begun with a recovery code, of which a person has one for each time that all was lost. */
const MOST_RECOVERED = 20;

interface RowRecord {
  readonly row_id: string;
  readonly account_id: string;
  readonly circle_id: string;
  readonly entry: string;
  readonly statement: number;
  readonly begun_at: number;
  readonly sent_at: number;
  readonly newest: number;
  readonly places: number;
}
const rowOf = (row: RowRecord): StoredLibraryRow => ({
  row: row.row_id,
  accountId: row.account_id,
  list: row.circle_id,
  entry: row.entry,
  statement: row.statement,
  begunAt: row.begun_at,
  sentAt: row.sent_at,
  newest: row.newest,
  places: row.places,
});

interface FileRecord {
  readonly number: number;
  readonly kind: string;
  readonly bytes: number;
  readonly by_own: number;
  readonly sent_at: number;
}
const fileOf = (file: FileRecord): StoredLibraryFile => ({
  number: file.number,
  kind: file.kind as LibraryFileKind,
  bytes: file.bytes,
  byOwn: file.by_own === 1,
  sentAt: file.sent_at,
});

/** What a row holds, counted again from its files. */
const COUNTED = `UPDATE library_rows SET (newest, places, files, bytes, needed_files, needed_bytes) = (
    SELECT coalesce(max(number), 0), count(*), count(CASE WHEN kind <> 'dropped' THEN 1 END),
      coalesce(sum(bytes), 0), count(CASE WHEN kind IN ('keys', 'note') THEN 1 END),
      coalesce(sum(CASE WHEN kind IN ('keys', 'note') THEN bytes END), 0)
    FROM library_files WHERE library_files.row_id = library_rows.row_id)`;
const SPACE = `SELECT coalesce(sum(bytes), 0) AS bytes, coalesce(sum(files), 0) AS files,
  coalesce(sum(places), 0) AS places FROM library_rows`;
const NEEDED = `SELECT coalesce(sum(needed_bytes), 0) AS bytes,
  coalesce(sum(needed_files), 0) AS files, coalesce(sum(needed_files), 0) AS places
  FROM library_rows`;

/**
 * What the service knows of every account's library. The bytes of the files
 * are beside it, on the disk: written before one is named here, and removed
 * after it is not any more.
 */
export class LibraryRecords {
  readonly #db: Database;
  readonly disk: LibraryDisk;
  readonly #clock: Clock;

  constructor(db: Database, disk: LibraryDisk, clock: Clock) {
    this.#db = db;
    this.disk = disk;
    this.#clock = clock;
  }

  // What the operator set.

  rules(): LibraryRules {
    const row = this.#db
      .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'library'")
      .get();
    return row === null ? RULES : { ...RULES, ...(JSON.parse(row.value) as Partial<LibraryRules>) };
  }

  setRules(change: Partial<LibraryRules>): void {
    this.#db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('library', ?)")
      .run(JSON.stringify({ ...this.rules(), ...change }));
  }

  // How much there is.

  #space(sql: string, ...given: ReadonlyArray<string>): LibrarySpace {
    const none = { bytes: 0, files: 0, places: 0 };
    return this.#db.query<LibrarySpace, string[]>(sql).get(...given) ?? none;
  }

  space(accountId: string): LibrarySpace {
    return this.#space(`${SPACE} WHERE account_id = ?`, accountId);
  }

  spaceOfAll(): LibrarySpace {
    return this.#space(SPACE);
  }

  /** What key files and notes take: those of an account, and those of one computer in it. */
  needed(
    accountId: string,
    entry: string,
  ): { readonly all: LibrarySpace; readonly own: LibrarySpace } {
    return {
      all: this.#space(`${NEEDED} WHERE account_id = ?`, accountId),
      own: this.#space(`${NEEDED} WHERE account_id = ? AND entry = ?`, accountId, entry),
    };
  }

  /** Accounts with something here, the largest first. */
  accounts(): ReadonlyArray<{ readonly accountId: string; readonly bytes: number }> {
    return this.#db
      .query<{ accountId: string; bytes: number }, []>(
        `SELECT account_id AS accountId, sum(bytes) AS bytes FROM library_rows
         GROUP BY account_id ORDER BY bytes DESC, account_id`,
      )
      .all();
  }

  // Rows and their files.

  row(row: string): StoredLibraryRow | undefined {
    const found = this.#db
      .query<RowRecord, [string]>("SELECT * FROM library_rows WHERE row_id = ?")
      .get(row);
    return found === null ? undefined : rowOf(found);
  }

  rows(accountId: string): ReadonlyArray<StoredLibraryRow> {
    return this.#db
      .query<RowRecord, [string]>(
        "SELECT * FROM library_rows WHERE account_id = ? ORDER BY begun_at, row_id",
      )
      .all(accountId)
      .map(rowOf);
  }

  file(row: string, number: number): StoredLibraryFile | undefined {
    const found = this.#db
      .query<FileRecord, [string, number]>(
        "SELECT * FROM library_files WHERE row_id = ? AND number = ?",
      )
      .get(row, number);
    return found === null ? undefined : fileOf(found);
  }

  /** In the order of their places. */
  filesAfter(row: string, after: number, most: number): ReadonlyArray<StoredLibraryFile> {
    return this.#db
      .query<FileRecord, [string, number, number]>(
        "SELECT * FROM library_files WHERE row_id = ? AND number > ? ORDER BY number LIMIT ?",
      )
      .all(row, after, most)
      .map(fileOf);
  }

  /** Its bytes are on the disk already. */
  put(input: {
    readonly row: Pick<StoredLibraryRow, "row" | "accountId" | "list" | "entry" | "statement">;
    readonly number: number;
    readonly kind: Exclude<LibraryFileKind, "dropped">;
    readonly byOwn: boolean;
    readonly bytes: number;
    readonly facts: ReadonlyArray<LibraryFact>;
  }): void {
    const { bytes, facts, kind, number } = input;
    const { accountId, entry, list, row, statement } = input.row;
    const byOwn = input.byOwn ? 1 : 0;
    const now = this.#clock();
    this.#db.transaction(() => {
      const before = this.file(row, number);
      this.#db
        .query(
          `INSERT INTO library_rows
             (row_id, account_id, circle_id, entry, statement, begun_at, sent_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
           ON CONFLICT (row_id) DO UPDATE SET sent_at = iif(?7, excluded.sent_at, sent_at)`,
        )
        .run(row, accountId, list, entry, statement, now, byOwn);
      this.#db
        .query(
          `INSERT OR REPLACE INTO library_files (row_id, number, kind, bytes, by_own, sent_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(row, number, kind, bytes, byOwn, now);
      if (before === undefined) {
        const needed = kind === "change" ? 0 : 1;
        this.#db
          .query(
            `UPDATE library_rows SET newest = max(newest, ?2), places = places + 1,
               files = files + 1, bytes = bytes + ?3, needed_files = needed_files + ?4,
               needed_bytes = needed_bytes + ?5 WHERE row_id = ?1`,
          )
          .run(row, number, bytes, needed, needed * bytes);
      } else {
        this.#count(row);
      }
      let room = facts.length === 0 ? 0 : LIBRARY_MOST_FACTS - this.countFacts(accountId);
      for (const { kind: fact, what } of facts) {
        if (room <= 0) break;
        room -= this.#db
          .query("INSERT OR IGNORE INTO library_facts (row_id, kind, what) VALUES (?, ?, ?)")
          .run(row, fact, what).changes;
      }
    })();
  }

  /** Counts a row again from its files, which takes longer the more there are. */
  #count(row: string): void {
    this.#db.query(`${COUNTED} WHERE row_id = ?`).run(row);
  }

  /** Keeps that a file was at each place, and nothing of what it was. */
  drop(row: string, numbers: ReadonlyArray<number>): void {
    this.#db.transaction(() => {
      const one = this.#db.query(
        "UPDATE library_files SET kind = 'dropped', bytes = 0 WHERE row_id = ? AND number = ?",
      );
      for (const number of numbers) one.run(row, number);
      this.#count(row);
    })();
  }

  /** Makes these places empty: their bytes are lost, for whoever has them to hand back. */
  forget(row: string, numbers: ReadonlyArray<number>): void {
    this.#db.transaction(() => {
      const one = this.#db.query("DELETE FROM library_files WHERE row_id = ? AND number = ?");
      for (const number of numbers) one.run(row, number);
      this.#count(row);
    })();
  }

  countFacts(accountId: string): number {
    return (
      this.#db
        .query<{ count: number }, [string]>(
          `SELECT count(*) AS count FROM library_rows
           JOIN library_facts ON library_facts.row_id = library_rows.row_id
           WHERE library_rows.account_id = ?`,
        )
        .get(accountId)?.count ?? 0
    );
  }

  /** What the computers' key files said that decides who has a right to which row. */
  facts(accountId: string): ReadonlyArray<LibraryRowFacts> {
    const byRow = new Map<string, Record<LibraryFactKind, Map<string, number>>>();
    const none = () => ({
      gives: new Map<string, number>(),
      begun: new Map<string, number>(),
      made: new Map<string, number>(),
      given: new Map<string, number>(),
      ended: new Map<string, number>(),
    });
    const all = this.#db
      .query<{ row_id: string; seq: number; kind: LibraryFactKind; what: string }, [string]>(
        `SELECT library_facts.* FROM library_facts
         JOIN library_rows ON library_rows.row_id = library_facts.row_id
         WHERE library_rows.account_id = ? ORDER BY library_facts.seq`,
      )
      .all(accountId);
    for (const { kind, row_id: row, seq, what } of all) {
      let facts = byRow.get(row);
      if (facts === undefined) byRow.set(row, (facts = none()));
      facts[kind].set(what, seq);
    }
    const recovered = all.filter(({ kind }) => kind === "begun").length;
    const isWhole = all.length < LIBRARY_MOST_FACTS && recovered <= MOST_RECOVERED;
    return this.rows(accountId).map(({ entry, row }) => {
      const { begun, ended, given, gives, made } = byRow.get(row) ?? none();
      const [used] = begun;
      return {
        row,
        entry,
        gives,
        codesMade: isWhole ? made : new Map<string, number>(),
        codesGiven: isWhole ? given : new Map<string, number>(),
        codesEnded: ended,
        ...(used === undefined ? {} : { begunWith: { code: used[0], at: used[1] } }),
      };
    });
  }

  // Rows that are over.

  isOver(row: string): boolean {
    return this.#db.query("SELECT 1 FROM library_over WHERE row_id = ?").get(row) !== null;
  }

  countOver(accountId: string): number {
    return (
      this.#db
        .query<{ count: number }, [string]>(
          "SELECT count(*) AS count FROM library_over WHERE account_id = ?",
        )
        .get(accountId)?.count ?? 0
    );
  }

  /** Every statement that began a row by this acceptance, of rows that are over too. */
  statementsOf(accountId: string, entry: string): ReadonlyArray<number> {
    return this.#db
      .query<{ statement: number }, [string, string]>(
        `SELECT statement FROM library_rows WHERE account_id = ?1 AND entry = ?2
         UNION ALL SELECT statement FROM library_over WHERE account_id = ?1 AND entry = ?2`,
      )
      .all(accountId, entry)
      .map(({ statement }) => statement);
  }

  /** Each thing that was signed, once. What was ordered without a computer has no signature. */
  over(accountId: string): ReadonlyArray<ConnectLibraryOver> {
    return this.#db
      .query<{ said: string }, [string]>(
        "SELECT DISTINCT said FROM library_over WHERE account_id = ? AND said IS NOT NULL",
      )
      .all(accountId)
      .map(({ said }) => JSON.parse(said) as ConnectLibraryOver);
  }

  end(accountId: string, rows: ReadonlyArray<string>, said: ConnectLibraryOver | undefined): void {
    this.#db.transaction(() => {
      const text = said === undefined ? null : JSON.stringify(said);
      for (const row of rows) {
        const held = this.row(row);
        this.#db
          .query(
            `INSERT INTO library_over (row_id, account_id, entry, statement, said)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (row_id) DO UPDATE SET said = coalesce(said, excluded.said)`,
          )
          .run(row, accountId, held?.entry ?? null, held?.statement ?? null, text);
        this.#db.query("DELETE FROM library_rows WHERE row_id = ?").run(row);
      }
      if (this.rows(accountId).length === 0) this.takeBackOrder(accountId);
    })();
  }

  // Everything, ordered by somebody without a computer that may do it at once.

  order(accountId: string): { readonly askedAt: number; readonly dueAt: number } | undefined {
    const row = this.#db
      .query<{ asked_at: number; due_at: number }, [string]>(
        "SELECT asked_at, due_at FROM library_orders WHERE account_id = ?",
      )
      .get(accountId);
    return row === null ? undefined : { askedAt: row.asked_at, dueAt: row.due_at };
  }

  /** The first order stands, so asking again does not put it off. */
  setOrder(accountId: string, afterMs: number): void {
    const now = this.#clock();
    this.#db
      .query("INSERT OR IGNORE INTO library_orders (account_id, asked_at, due_at) VALUES (?, ?, ?)")
      .run(accountId, now, now + afterMs);
  }

  takeBackOrder(accountId: string): boolean {
    return (
      this.#db.query("DELETE FROM library_orders WHERE account_id = ?").run(accountId).changes > 0
    );
  }

  /** Ends what was ordered and is due, of the rows there were when each order was given. */
  carryOutOrders(): ReadonlyArray<{
    readonly accountId: string;
    readonly rows: ReadonlyArray<string>;
  }> {
    const due = this.#db
      .query<{ account_id: string; asked_at: number }, [number]>(
        "SELECT account_id, asked_at FROM library_orders WHERE due_at <= ?",
      )
      .all(this.#clock());
    return due.map(({ account_id: accountId, asked_at: askedAt }) => {
      const rows = this.rows(accountId)
        .filter(({ begunAt }) => begunAt <= askedAt)
        .map(({ row }) => row);
      this.end(accountId, rows, undefined);
      this.takeBackOrder(accountId);
      return { accountId, rows };
    });
  }

  // The disk beside it, and a restore.

  /** Every account with something here, on the disk or by name. */
  async accountsAnywhere(): Promise<ReadonlySet<string>> {
    const named = this.accounts().map(({ accountId }) => accountId);
    return new Set([...named, ...(await this.disk.accountsThere())]);
  }

  /** Empties the places of an account whose bytes are lost, and answers how many. */
  async compareWithDisk(accountId: string): Promise<number> {
    const named = new Map<string, Map<number, number>>();
    for (const { row } of this.rows(accountId)) {
      const files = this.filesAfter(row, 0, -1).filter(({ kind }) => kind !== "dropped");
      named.set(row, new Map(files.map(({ bytes, number }) => [number, bytes])));
    }
    const lost = await this.disk.compare(accountId, named);
    for (const [row, numbers] of lost) this.forget(row, numbers);
    return [...lost.values()].reduce((sum, numbers) => sum + numbers.length, 0);
  }

  /**
   * Takes everything out of the way of a restore, inside its transaction. What
   * is here and what the backup has are then put together: neither says less
   * than was once handed in, and what is over or dropped in one of them stays so.
   */
  setAside(): { readonly putBack: (backup: ReadonlySet<string>) => void } {
    const has = (table: string) => `SELECT 1 FROM main.${table} AS held`;
    for (const table of LIBRARY_NAMES) {
      this.#db.exec(`CREATE TEMP TABLE kept_${table} AS SELECT * FROM main.${table}`);
    }
    return {
      putBack: (backup) => {
        const isThere = LIBRARY_NAMES.every((table) => backup.has(table));
        const from = (table: string) => [`kept_${table}`, ...(isThere ? [`backup.${table}`] : [])];
        const ofAccount = `WHERE given.account_id IN (SELECT account_id FROM main.accounts)`;
        const ofRow = `WHERE EXISTS (${has("library_rows")} WHERE held.row_id = given.row_id)`;
        for (const over of from("library_over")) {
          this.#db.exec(
            `INSERT OR IGNORE INTO main.library_over SELECT * FROM ${over} AS given ${ofAccount}`,
          );
        }
        for (const rows of from("library_rows")) {
          this.#db.exec(
            `INSERT OR IGNORE INTO main.library_rows SELECT * FROM ${rows} AS given ${ofAccount}
             AND NOT EXISTS (${has("library_over")} WHERE held.row_id = given.row_id)`,
          );
        }
        for (const files of from("library_files")) {
          this.#db.exec(
            `INSERT INTO main.library_files SELECT * FROM ${files} AS given ${ofRow}
             ON CONFLICT (row_id, number) DO UPDATE SET kind = 'dropped', bytes = 0
             WHERE excluded.kind = 'dropped'`,
          );
        }
        // Which of two things was said first counts here, and the backup is the older one.
        for (const facts of from("library_facts").toReversed()) {
          this.#db.exec(
            `INSERT OR IGNORE INTO main.library_facts (row_id, kind, what)
             SELECT row_id, kind, what FROM ${facts} AS given ${ofRow} ORDER BY seq`,
          );
        }
        this.#db.exec(COUNTED);
        // One from the backup may have been taken back since, so it has to be given again.
        this.#db.exec(
          `INSERT OR IGNORE INTO main.library_orders
           SELECT * FROM kept_library_orders AS given ${ofAccount}`,
        );
        for (const table of LIBRARY_NAMES) this.#db.exec(`DROP TABLE kept_${table}`);
      },
    };
  }
}
