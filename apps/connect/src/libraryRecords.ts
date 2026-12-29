import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import type { ConnectLibraryOver } from "@octant/contracts/connect-library-store";
import type { LibraryRowFacts } from "@octant/domain/connect-library-rights";
import { GB, readKept } from "./allowances.ts";
import type { Clock } from "./limits.ts";
import type { LibraryDisk } from "./libraryDisk.ts";

// Every row stands under its account, as its name is whatever a computer says
// that it is, and one account's words have no bearing on another's.
export const LIBRARY_TABLES = `
  CREATE TABLE IF NOT EXISTS library_rows (
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    row_id TEXT NOT NULL,
    circle_id TEXT NOT NULL, entry TEXT NOT NULL, statement INTEGER NOT NULL,
    begun_at INTEGER NOT NULL, sent_at INTEGER NOT NULL,
    newest INTEGER NOT NULL DEFAULT 0, places INTEGER NOT NULL DEFAULT 0,
    files INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (account_id, row_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS library_files (
    account_id TEXT NOT NULL, row_id TEXT NOT NULL, number INTEGER NOT NULL,
    kind TEXT NOT NULL, bytes INTEGER NOT NULL, name TEXT NOT NULL,
    sent_by TEXT NOT NULL, sent_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, row_id, number),
    FOREIGN KEY (account_id, row_id) REFERENCES library_rows(account_id, row_id) ON DELETE CASCADE
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS library_files_needed ON library_files(account_id, sent_by, bytes)
    WHERE kind IN ('keys', 'note');
  CREATE TABLE IF NOT EXISTS library_facts (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL, row_id TEXT NOT NULL, kind TEXT NOT NULL, what TEXT NOT NULL,
    UNIQUE (account_id, row_id, kind, what),
    FOREIGN KEY (account_id, row_id) REFERENCES library_rows(account_id, row_id) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE IF NOT EXISTS library_said (
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    digest TEXT NOT NULL, text TEXT NOT NULL,
    PRIMARY KEY (account_id, digest)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS library_over (
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    row_id TEXT NOT NULL, entry TEXT, statement INTEGER,
    PRIMARY KEY (account_id, row_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS library_orders (
    account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    asked_at INTEGER NOT NULL, due_at INTEGER NOT NULL
  ) STRICT;
`;

/** The accounts that have a library here. */
export const LIBRARY_ACCOUNTS = "SELECT account_id FROM main.library_rows";
const LIBRARY_NAMES = [
  "library_rows",
  "library_files",
  "library_facts",
  "library_said",
  "library_over",
  "library_orders",
] as const;

export interface LibraryRules {
  /** Whether new versions are taken. */
  readonly takes: boolean;
  /** What every account keeps together. What each may is in its allowance. */
  readonly allBytes: number;
}
const RULES: LibraryRules = { takes: false, allBytes: 10 * GB };

/** What a file is, as whoever sent it called it, and one that was dropped. */
export type LibraryFileKind = "keys" | "change" | "note" | "dropped";

/** A row by its name, in the account that it is of. */
export interface LibraryRowAt {
  readonly accountId: string;
  readonly row: string;
}

export interface StoredLibraryRow extends LibraryRowAt {
  /** The signed list it was begun on, and the acceptance and number that its statement names. */
  readonly list: string;
  readonly entry: string;
  readonly statement: number;
  readonly begunAt: number;
  readonly sentAt: number;
  /** The furthest place that has or had a file, and how many have or had one. */
  readonly newest: number;
  readonly places: number;
  /** Those that are there, and what they take. */
  readonly files: number;
  readonly bytes: number;
}

export interface StoredLibraryFile {
  readonly number: number;
  readonly kind: LibraryFileKind;
  readonly bytes: number;
  /** What its bytes are called on the disk. Of one that was dropped, what they were. */
  readonly name: string;
  /** The acceptance of the computer that sent it, which may be another than the row's own. */
  readonly sentBy: string;
  readonly sentAt: number;
}

/** `cut` says that a row's computer said more than was kept of it. */
export type LibraryFactKind = "gives" | "begun" | "made" | "given" | "ended" | "cut";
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
  readonly files: number;
  readonly bytes: number;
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
  files: row.files,
  bytes: row.bytes,
});

interface FileRecord {
  readonly number: number;
  readonly kind: string;
  readonly bytes: number;
  readonly name: string;
  readonly sent_by: string;
  readonly sent_at: number;
}
const fileOf = (file: FileRecord): StoredLibraryFile => ({
  number: file.number,
  kind: file.kind as LibraryFileKind,
  bytes: file.bytes,
  name: file.name,
  sentBy: file.sent_by,
  sentAt: file.sent_at,
});

/** What a row holds, counted again from its files. */
const COUNTED = `UPDATE library_rows SET (newest, places, files, bytes) = (
    SELECT coalesce(max(number), 0), count(*), count(CASE WHEN kind <> 'dropped' THEN 1 END),
      coalesce(sum(bytes), 0)
    FROM library_files AS each
    WHERE each.account_id = library_rows.account_id AND each.row_id = library_rows.row_id)`;
const SPACE = `SELECT coalesce(sum(bytes), 0) AS bytes, coalesce(sum(files), 0) AS files,
  coalesce(sum(places), 0) AS places FROM library_rows`;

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
    if (row === null) return RULES;
    const rules = { ...RULES, ...(JSON.parse(row.value) as Partial<LibraryRules>) };
    return { ...rules, allBytes: readKept(rules.allBytes) };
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

  #byEntry(sql: string, accountId: string): ReadonlyMap<string, number> {
    const all = this.#db.query<{ entry: string; sum: number }, [string]>(sql).all(accountId);
    return new Map(all.map(({ entry, sum }) => [entry, sum]));
  }

  /** How many bytes of key files and notes each computer sent, by its acceptance. */
  neededBytes(accountId: string): ReadonlyMap<string, number> {
    return this.#byEntry(
      `SELECT sent_by AS entry, sum(bytes) AS sum FROM library_files
       WHERE account_id = ? AND kind IN ('keys', 'note') GROUP BY sent_by`,
      accountId,
    );
  }

  /** How much is kept of what the rows of each computer say, by its acceptance. */
  factsKept(accountId: string): ReadonlyMap<string, number> {
    return this.#byEntry(
      `SELECT entry, count(*) AS sum FROM library_facts JOIN library_rows USING (account_id, row_id)
       WHERE account_id = ? GROUP BY entry`,
      accountId,
    );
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

  row({ accountId, row }: LibraryRowAt): StoredLibraryRow | undefined {
    const found = this.#db
      .query<RowRecord, [string, string]>(
        "SELECT * FROM library_rows WHERE account_id = ? AND row_id = ?",
      )
      .get(accountId, row);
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

  countRows(accountId: string): number {
    return (
      this.#db
        .query<{ count: number }, [string]>(
          "SELECT count(*) AS count FROM library_rows WHERE account_id = ?",
        )
        .get(accountId)?.count ?? 0
    );
  }

  file({ accountId, row }: LibraryRowAt, number: number): StoredLibraryFile | undefined {
    const found = this.#db
      .query<FileRecord, [string, string, number]>(
        "SELECT * FROM library_files WHERE account_id = ? AND row_id = ? AND number = ?",
      )
      .get(accountId, row, number);
    return found === null ? undefined : fileOf(found);
  }

  /** In the order of their places. */
  filesAfter(
    { accountId, row }: LibraryRowAt,
    after: number,
    most: number,
  ): ReadonlyArray<StoredLibraryFile> {
    return this.#db
      .query<FileRecord, [string, string, number, number]>(
        `SELECT * FROM library_files WHERE account_id = ? AND row_id = ? AND number > ?
         ORDER BY number LIMIT ?`,
      )
      .all(accountId, row, after, most)
      .map(fileOf);
  }

  /** Its bytes are on the disk already. Answers which one it took the place of. */
  put(input: {
    readonly row: LibraryRowAt & Pick<StoredLibraryRow, "list" | "entry" | "statement">;
    readonly number: number;
    readonly kind: Exclude<LibraryFileKind, "dropped">;
    readonly name: string;
    readonly sentBy: string;
    readonly bytes: number;
    readonly facts: ReadonlyArray<LibraryFact>;
    /** How many of those may be kept, but for those that are already. */
    readonly mostFacts: number;
  }): StoredLibraryFile | undefined {
    const { bytes, facts, kind, mostFacts, name, number, sentBy } = input;
    const { accountId, entry, list, row, statement } = input.row;
    const now = this.#clock();
    return this.#db.transaction(() => {
      const before = this.file(input.row, number);
      this.#db
        .query(
          `INSERT INTO library_rows
             (account_id, row_id, circle_id, entry, statement, begun_at, sent_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) ON CONFLICT (account_id, row_id)
           DO UPDATE SET sent_at = iif(entry = ?7, excluded.sent_at, sent_at)`,
        )
        .run(accountId, row, list, entry, statement, now, sentBy);
      this.#db
        .query(
          `INSERT OR REPLACE INTO library_files
             (account_id, row_id, number, kind, bytes, name, sent_by, sent_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(accountId, row, number, kind, bytes, name, sentBy, now);
      if (before === undefined) {
        this.#db
          .query(
            `UPDATE library_rows SET newest = max(newest, ?3), places = places + 1,
               files = files + 1, bytes = bytes + ?4 WHERE account_id = ?1 AND row_id = ?2`,
          )
          .run(accountId, row, number, bytes);
      } else {
        this.#count(input.row);
      }
      const keep = this.#db.query(
        "INSERT OR IGNORE INTO library_facts (account_id, row_id, kind, what) VALUES (?, ?, ?, ?)",
      );
      let room = mostFacts;
      for (const { kind: fact, what } of facts) {
        if (room <= 0) {
          keep.run(accountId, row, "cut", "");
          break;
        }
        room -= keep.run(accountId, row, fact, what).changes;
      }
      return before;
    })();
  }

  /** Counts a row again from its files, which takes longer the more there are. */
  #count({ accountId, row }: LibraryRowAt): void {
    this.#db.query(`${COUNTED} WHERE account_id = ? AND row_id = ?`).run(accountId, row);
  }

  /** Keeps that a file was at each place, and nothing of what it was. */
  drop(at: LibraryRowAt, files: ReadonlyArray<StoredLibraryFile>): void {
    this.#db.transaction(() => {
      const one = this.#db.query(
        `UPDATE library_files SET kind = 'dropped', bytes = 0
         WHERE account_id = ? AND row_id = ? AND number = ?`,
      );
      for (const { number } of files) one.run(at.accountId, at.row, number);
      this.#count(at);
    })();
  }

  /** Makes these places empty: their bytes are lost, for whoever has them to hand back. */
  #forget(at: LibraryRowAt, files: ReadonlyArray<StoredLibraryFile>): void {
    this.#db.transaction(() => {
      // Another one may stand at that place since the disk was asked.
      const one = this.#db.query(
        "DELETE FROM library_files WHERE account_id = ? AND row_id = ? AND number = ? AND name = ?",
      );
      for (const { name, number } of files) one.run(at.accountId, at.row, number, name);
      this.#count(at);
    })();
  }

  countFacts(accountId: string): number {
    return (
      this.#db
        .query<{ count: number }, [string]>(
          "SELECT count(*) AS count FROM library_facts WHERE account_id = ?",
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
      cut: new Map<string, number>(),
    });
    const all = this.#db
      .query<{ row_id: string; seq: number; kind: LibraryFactKind; what: string }, [string]>(
        "SELECT * FROM library_facts WHERE account_id = ? ORDER BY seq",
      )
      .all(accountId);
    for (const { kind, row_id: row, seq, what } of all) {
      let facts = byRow.get(row);
      if (facts === undefined) byRow.set(row, (facts = none()));
      facts[kind].set(what, seq);
    }
    // What was not kept may have been that a code stands no more, so then none gives a right.
    const recovered = all.filter(({ kind }) => kind === "begun").length;
    const isWhole = recovered <= MOST_RECOVERED && all.every(({ kind }) => kind !== "cut");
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

  isOver({ accountId, row }: LibraryRowAt): boolean {
    return (
      this.#db
        .query("SELECT 1 FROM library_over WHERE account_id = ? AND row_id = ?")
        .get(accountId, row) !== null
    );
  }

  /** How many rows are over, and how much was said of them. */
  spaceOfOver(accountId: string): { readonly rows: number; readonly bytes: number } {
    const none = { rows: 0, bytes: 0 };
    return (
      this.#db
        .query<{ rows: number; bytes: number }, [string]>(
          `SELECT (SELECT count(*) FROM library_over WHERE account_id = ?1) AS rows,
             (SELECT coalesce(sum(length(text)), 0) FROM library_said WHERE account_id = ?1) AS bytes`,
        )
        .get(accountId) ?? none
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

  /** Each thing that was signed. What was ordered without a computer has no signature. */
  over(accountId: string): ReadonlyArray<ConnectLibraryOver> {
    return this.#db
      .query<{ text: string }, [string]>("SELECT text FROM library_said WHERE account_id = ?")
      .all(accountId)
      .map(({ text }) => JSON.parse(text) as ConnectLibraryOver);
  }

  /** Each row that is over, also one that nobody signed for. */
  overRows(accountId: string): ReadonlyArray<{ readonly row: string; readonly entry?: string }> {
    return this.#db
      .query<{ row_id: string; entry: string | null }, [string]>(
        "SELECT row_id, entry FROM library_over WHERE account_id = ? ORDER BY row_id",
      )
      .all(accountId)
      .map(({ entry, row_id: row }) => (entry === null ? { row } : { row, entry }));
  }

  end(accountId: string, rows: ReadonlyArray<string>, said: ConnectLibraryOver | undefined): void {
    this.#db.transaction(() => {
      if (said !== undefined) {
        const text = JSON.stringify(said);
        const digest = createHash("sha256").update(text).digest("hex");
        this.#db
          .query("INSERT OR IGNORE INTO library_said (account_id, digest, text) VALUES (?, ?, ?)")
          .run(accountId, digest, text);
      }
      for (const row of rows) {
        const held = this.row({ accountId, row });
        this.#db
          .query(
            `INSERT OR IGNORE INTO library_over (account_id, row_id, entry, statement)
             VALUES (?, ?, ?, ?)`,
          )
          .run(accountId, row, held?.entry ?? null, held?.statement ?? null);
        this.#db
          .query("DELETE FROM library_rows WHERE account_id = ? AND row_id = ?")
          .run(accountId, row);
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

  /** The accounts whose order is due. */
  dueOrders(): ReadonlyArray<string> {
    return this.#db
      .query<{ account_id: string }, [number]>(
        "SELECT account_id FROM library_orders WHERE due_at <= ?",
      )
      .all(this.#clock())
      .map((order) => order.account_id);
  }

  /** Ends the rows there were when it was ordered, if it still is and is due, and answers which. */
  carryOutOrder(accountId: string): ReadonlyArray<string> {
    const order = this.order(accountId);
    if (order === undefined || order.dueAt > this.#clock()) return [];
    const rows = this.rows(accountId)
      .filter(({ begunAt }) => begunAt <= order.askedAt)
      .map(({ row }) => row);
    this.end(accountId, rows, undefined);
    this.takeBackOrder(accountId);
    return rows;
  }

  // The disk beside it, and a restore.

  /** Every account with something here, on the disk or by name. */
  async accountsAnywhere(): Promise<ReadonlySet<string>> {
    const named = this.accounts().map(({ accountId }) => accountId);
    return new Set([...named, ...(await this.disk.accountsThere())]);
  }

  /** Empties the places of an account whose bytes are lost, and answers how many. */
  async forgetLost(accountId: string): Promise<number> {
    let count = 0;
    for (const { row } of this.rows(accountId)) {
      const at = { accountId, row };
      const files = this.filesAfter(at, 0, -1).filter(({ kind }) => kind !== "dropped");
      const lost = await this.disk.lost(at, files);
      if (lost.length > 0) this.#forget(at, lost);
      count += lost.length;
    }
    return count;
  }

  /** Removes what is on the disk of an account and has no name here, once it is that old. */
  async removeUnnamed(accountId: string, olderThanMs: number): Promise<void> {
    const rows = this.rows(accountId).map(({ row }) => row);
    await this.disk.removeUnnamed(accountId, olderThanMs, rows, (row) => {
      const files = this.filesAfter({ accountId, row }, 0, -1);
      return new Set(files.flatMap(({ kind, name }) => (kind === "dropped" ? [] : [name])));
    });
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
        const isSame = "held.account_id = given.account_id AND held.row_id = given.row_id";
        const ofRow = `WHERE EXISTS (${has("library_rows")} WHERE ${isSame})`;
        for (const table of ["library_said", "library_over"]) {
          for (const each of from(table)) {
            this.#db.exec(
              `INSERT OR IGNORE INTO main.${table} SELECT * FROM ${each} AS given ${ofAccount}`,
            );
          }
        }
        for (const rows of from("library_rows")) {
          this.#db.exec(
            `INSERT OR IGNORE INTO main.library_rows SELECT * FROM ${rows} AS given ${ofAccount}
             AND NOT EXISTS (${has("library_over")} WHERE ${isSame})`,
          );
        }
        for (const files of from("library_files")) {
          this.#db.exec(
            `INSERT INTO main.library_files SELECT * FROM ${files} AS given ${ofRow}
             ON CONFLICT (account_id, row_id, number) DO UPDATE SET kind = 'dropped', bytes = 0
             WHERE excluded.kind = 'dropped'`,
          );
        }
        // Which of two things was said first counts here, and the backup is the older one.
        for (const facts of from("library_facts").toReversed()) {
          this.#db.exec(
            `INSERT OR IGNORE INTO main.library_facts (account_id, row_id, kind, what)
             SELECT account_id, row_id, kind, what FROM ${facts} AS given ${ofRow} ORDER BY seq`,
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
