import type { Database } from "bun:sqlite";
import { CONNECT_ENTRY_IDLE_MS } from "@octant/contracts/octant-connect";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import {
  CONNECT_LEAVING_MS,
  CONNECT_SHARE_PASS_LIFETIME_MS,
} from "@octant/domain/octant-connect-policy";
import type { Clock } from "./limits.ts";

const DAY = 24 * 60 * 60 * 1000;
/** How long before an account goes that nobody uses its person is told. */
export const UNUSED_TOLD_MS = 30 * DAY;
/** A sign-in ends by itself after 90 days, and a person may be away for longer than that. */
export const UNUSED_MONTHS = { least: 6, most: 120 } as const;

export const DEPARTURE_TABLES = `
  CREATE TABLE IF NOT EXISTS link_lists (
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    circle_id TEXT NOT NULL, until INTEGER,
    PRIMARY KEY (account_id, circle_id)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS account_orders (
    account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    asked_at INTEGER NOT NULL, due_at INTEGER NOT NULL, asked_by TEXT
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS deleted_accounts (
    account_id TEXT PRIMARY KEY, at INTEGER NOT NULL, links_ended INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS ended_lists (
    circle_id TEXT PRIMARY KEY, entries TEXT NOT NULL, until INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS account_use (
    account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS told (
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    what TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (account_id, what)
  ) STRICT, WITHOUT ROWID;
`;

export interface AccountAt {
  readonly accountId: string;
  readonly email: string;
}
export interface UnusedAccount extends AccountAt {
  readonly listedAt: number;
  readonly usedAt: number;
}
export interface ToldAccount extends AccountAt {
  /** It accepted earlier terms, so these are new to it. */
  readonly acceptedBefore: boolean;
}

/** So many months later by the calendar, or earlier. */
export function monthsFrom(at: number, months: number): number {
  const then = new Date(at);
  const day = then.getUTCDate();
  then.setUTCMonth(then.getUTCMonth() + months);
  // A month without that day would run on into the next one.
  if (then.getUTCDate() !== day) then.setUTCDate(0);
  return then.getTime();
}

const LISTED = "accounts JOIN listed_addresses USING (email)";
/** What somebody was mailed when nobody had used the account for long. */
const UNUSED = "unused";
/** The person must have been able to sign in throughout the warning period. */
const DUE_UNUSED = `SELECT accounts.account_id AS accountId, email
  FROM ${LISTED} JOIN account_use USING (account_id)
  JOIN told ON told.account_id = accounts.account_id AND told.what = ?
  WHERE account_use.at <= ? AND told.at <= ?
    AND told.at > account_use.at AND told.at > listed_addresses.added_at`;
/** And when there were terms of that day to accept. */
const ofTerms = (from: string) => `terms:${from}`;

/**
 * What the service writes down so that an account can go: under which lists it
 * gave out passes for links, who ordered it to go, when it was last used and
 * what its person was mailed. Of one that went only its random number stays.
 */
export class Departures {
  readonly #db: Database;
  readonly #clock: Clock;

  constructor(db: Database, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  // Links, by the list that stood when a pass for one was given.

  noteLink(accountId: string, circleId: string, until: number): void {
    // Without a last day it is kept for good, whatever a later pass says.
    this.#db
      .query(
        `INSERT INTO link_lists (account_id, circle_id, until) VALUES (?, ?, ?)
         ON CONFLICT (account_id, circle_id) DO UPDATE SET until = max(until, excluded.until)`,
      )
      .run(accountId, circleId, Number.isFinite(until) ? until : null);
  }

  /** The lists that links were published under which may be live. */
  linkLists(accountId: string): ReadonlyArray<string> {
    return this.#db
      .query<{ circle_id: string }, [string, number]>(
        "SELECT circle_id FROM link_lists WHERE account_id = ? AND (until IS NULL OR until > ?)",
      )
      .all(accountId, this.#clock())
      .map((row) => row.circle_id);
  }

  /** All that are written down, also those whose last link has ended. */
  allLinkLists(
    accountId: string,
  ): ReadonlyArray<{ readonly list: string; readonly until: number | undefined }> {
    return this.#db
      .query<{ circle_id: string; until: number | null }, [string]>(
        "SELECT circle_id, until FROM link_lists WHERE account_id = ? ORDER BY until",
      )
      .all(accountId)
      .map((row) => ({ list: row.circle_id, until: row.until ?? undefined }));
  }

  // Ordered to go.

  order(
    accountId: string,
  ):
    | { readonly askedAt: number; readonly dueAt: number; readonly by: string | undefined }
    | undefined {
    const row = this.#db
      .query<{ asked_at: number; due_at: number; asked_by: string | null }, [string]>(
        "SELECT asked_at, due_at, asked_by FROM account_orders WHERE account_id = ?",
      )
      .get(accountId);
    return row === null
      ? undefined
      : { askedAt: row.asked_at, dueAt: row.due_at, by: row.asked_by ?? undefined };
  }

  /**
   * The first order stands, so asking again does not put it off. Answers whether this was it.
   * `by` is the key that whoever asks has on a list, or would have.
   */
  setOrder(accountId: string, by: string | undefined): boolean {
    const now = this.#clock();
    return (
      this.#db
        .query(
          `INSERT OR IGNORE INTO account_orders (account_id, asked_at, due_at, asked_by)
           VALUES (?, ?, ?, ?)`,
        )
        .run(accountId, now, now + CONNECT_LEAVING_MS, by ?? null).changes > 0
    );
  }

  takeBackOrder(accountId: string): boolean {
    return (
      this.#db.query("DELETE FROM account_orders WHERE account_id = ?").run(accountId).changes > 0
    );
  }

  dueOrders(): ReadonlyArray<AccountAt> {
    return this.#db
      .query<AccountAt, [number]>(
        `SELECT account_id AS accountId, email FROM account_orders JOIN accounts USING (account_id)
         WHERE due_at <= ?`,
      )
      .all(this.#clock());
  }

  // Those that went.

  noteDeleted(accountId: string): void {
    this.#db
      .query(
        "INSERT OR IGNORE INTO deleted_accounts (account_id, at, links_ended) VALUES (?, ?, 0)",
      )
      .run(accountId, this.#clock());
  }

  isDeleted(accountId: string): boolean {
    return (
      this.#db.query("SELECT 1 FROM deleted_accounts WHERE account_id = ?").get(accountId) !== null
    );
  }

  /**
   * How the list ended that a computer closed with its account, for those that
   * were away. It names keys and nobody, and stays as long as a sign-in could
   * have waited for its computer to come back.
   */
  noteEndedList(circleId: string, entries: ReadonlyArray<ConnectCircleEntry>): void {
    this.#db
      .query("INSERT OR REPLACE INTO ended_lists (circle_id, entries, until) VALUES (?, ?, ?)")
      .run(circleId, JSON.stringify(entries), this.#clock() + CONNECT_ENTRY_IDLE_MS);
  }

  endedList(circleId: string): ReadonlyArray<ConnectCircleEntry> | undefined {
    const row = this.#db
      .query<{ entries: string }, [string, number]>(
        "SELECT entries FROM ended_lists WHERE circle_id = ? AND until > ?",
      )
      .get(circleId, this.#clock());
    return row === null ? undefined : (JSON.parse(row.entries) as ConnectCircleEntry[]);
  }

  dropEndedLists(): void {
    this.#db.query("DELETE FROM ended_lists WHERE until <= ?").run(this.#clock());
  }

  /** Those whose links may not all have been ended yet, the last to go first. */
  linksToEnd(): ReadonlyArray<string> {
    return this.#db
      .query<{ account_id: string }, []>(
        "SELECT account_id FROM deleted_accounts WHERE links_ended = 0 ORDER BY at DESC",
      )
      .all()
      .map((row) => row.account_id);
  }

  /**
   * Somebody may have held a pass for one more when that was asked for, so it is
   * done again until no such pass was good by then.
   */
  linksEnded(accountId: string, askedAt: number): void {
    this.#db
      .query("UPDATE deleted_accounts SET links_ended = 1 WHERE account_id = ? AND at < ?")
      .run(accountId, askedAt - CONNECT_SHARE_PASS_LIFETIME_MS);
  }

  // When an account was last used.

  /** After how many months without use an account goes; undefined while none does. */
  unusedMonths(): number | undefined {
    return this.#unused()?.months;
  }

  /** When that was last changed. */
  unusedSetAt(): number {
    return this.#unused()?.setAt ?? 0;
  }

  #unused(): { readonly months: number; readonly setAt: number } | undefined {
    const row = this.#db
      .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'unused'")
      .get();
    return row === null
      ? undefined
      : (JSON.parse(row.value) as { readonly months: number; readonly setAt: number });
  }

  /** Whoever was told a day by what was set before is told again by this. */
  setUnusedMonths(months: number | undefined): void {
    this.#db.transaction(() => {
      this.#db.query("DELETE FROM told WHERE what = ?").run(UNUSED);
      if (months === undefined) {
        this.#db.query("DELETE FROM meta WHERE key = 'unused'").run();
        return;
      }
      this.#db
        .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('unused', ?)")
        .run(JSON.stringify({ months, setAt: this.#clock() }));
    })();
  }

  /** Written down once a day at most. */
  used(accountId: string): void {
    this.#db
      .query(
        `INSERT INTO account_use (account_id, at) VALUES (?, ?)
         ON CONFLICT (account_id) DO UPDATE SET at = excluded.at WHERE excluded.at - at >= ${String(DAY)}`,
      )
      .run(accountId, this.#clock());
  }

  usedAt(accountId: string): number | undefined {
    return this.#db
      .query<{ at: number }, [string]>("SELECT at FROM account_use WHERE account_id = ?")
      .get(accountId)?.at;
  }

  /** One that nothing is written down of, as after a restore, counts from now on. */
  countFromNow(): void {
    this.#db
      .query(
        "INSERT OR IGNORE INTO account_use (account_id, at) SELECT account_id, ? FROM accounts",
      )
      .run(this.#clock());
  }

  /** An old warning counts only while its person could sign in to keep the account. */
  unusedToTell(since: number, most: number): ReadonlyArray<UnusedAccount> {
    return this.#db
      .query<UnusedAccount, [string, number, number, number]>(
        `SELECT accounts.account_id AS accountId, email, account_use.at AS usedAt,
           listed_addresses.added_at AS listedAt
         FROM ${LISTED} JOIN account_use USING (account_id)
         LEFT JOIN told ON told.account_id = accounts.account_id AND told.what = ?
         WHERE account_use.at <= ? AND listed_addresses.added_at < ?
           AND (told.at IS NULL OR told.at <= account_use.at OR told.at <= listed_addresses.added_at)
         ORDER BY account_use.at LIMIT ?`,
      )
      .all(UNUSED, since, this.#clock(), most);
  }

  /** Both the full period without use and the full notice must have elapsed. */
  #dueUnused(): readonly [string, number, number] | undefined {
    const rule = this.#unused();
    if (rule === undefined) return undefined;
    const now = this.#clock();
    const since = monthsFrom(now, -rule.months);
    return rule.setAt > since ? undefined : [UNUSED, since, now - UNUSED_TOLD_MS];
  }

  unusedToGo(): ReadonlyArray<AccountAt> {
    const due = this.#dueUnused();
    return due === undefined
      ? []
      : this.#db.query<AccountAt, [string, number, number]>(DUE_UNUSED).all(...due);
  }

  /** Check again inside the deletion transaction, since an operator can change access. */
  stillUnused(accountId: string, email: string): boolean {
    const due = this.#dueUnused();
    return (
      due !== undefined &&
      this.#db
        .query(`${DUE_UNUSED} AND accounts.account_id = ? AND email = ?`)
        .get(...due, accountId, email) !== null
    );
  }

  // What was mailed.

  /** The account may have gone while the mail was on its way. */
  #told(accountId: string, what: string): void {
    this.#db
      .query(
        `INSERT OR REPLACE INTO told (account_id, what, at)
         SELECT account_id, ?, ? FROM accounts WHERE account_id = ?`,
      )
      .run(what, this.#clock(), accountId);
  }

  /** Access, use and the rule can all change while another mail is on its way. */
  mayWarnUnused(account: UnusedAccount, setAt: number): boolean {
    return (
      this.#unused()?.setAt === setAt &&
      this.#db
        .query(
          `SELECT 1 FROM ${LISTED} JOIN account_use USING (account_id)
         WHERE accounts.account_id = ? AND listed_addresses.added_at = ? AND account_use.at = ?`,
        )
        .get(account.accountId, account.listedAt, account.usedAt) !== null
    );
  }

  toldUnused(account: UnusedAccount, setAt: number): void {
    this.#db.transaction(() => {
      if (this.mayWarnUnused(account, setAt)) this.#told(account.accountId, UNUSED);
    })();
  }

  toldTerms(accountId: string, from: string): void {
    this.#told(accountId, ofTerms(from));
  }

  /** What an account was told, for the person's own copy. */
  allTold(accountId: string): ReadonlyArray<{ readonly what: string; readonly at: number }> {
    return this.#db
      .query<{ what: string; at: number }, [string]>(
        "SELECT what, at FROM told WHERE account_id = ? ORDER BY at",
      )
      .all(accountId);
  }

  /** Those that have neither accepted the terms of that day nor been told of them. */
  termsToTell(from: string, most?: number): ReadonlyArray<ToldAccount> {
    return this.#db
      .query<
        { accountId: string; email: string; accepted: string | null },
        [string, string, number]
      >(
        `SELECT account_id AS accountId, email, accepted_terms.from_day AS accepted
         FROM ${LISTED} LEFT JOIN accepted_terms USING (account_id)
         WHERE accepted_terms.from_day IS NOT ?
           AND NOT EXISTS (SELECT 1 FROM told
             WHERE told.account_id = accounts.account_id AND told.what = ?)
         ORDER BY created_at LIMIT ?`,
      )
      .all(from, ofTerms(from), most ?? -1)
      .map(({ accepted, ...account }) => ({ ...account, acceptedBefore: accepted !== null }));
  }

  // A restore.

  /**
   * An account that went stays gone, also where only the backup knows that it
   * did. An order from the backup may have been taken back since, and what it
   * says of use is old, so neither comes back with it.
   */
  setAside(): {
    readonly keepGone: (backup: ReadonlySet<string>) => void;
    readonly putBack: (backup: ReadonlySet<string>) => void;
  } {
    for (const table of ["link_lists", "account_orders", "told"]) {
      this.#db.exec(`CREATE TEMP TABLE kept_${table} AS SELECT * FROM main.${table}`);
    }
    this.#db.exec("CREATE TEMP TABLE listed_here AS SELECT email FROM main.listed_addresses");
    const ofAccount = "WHERE account_id IN (SELECT account_id FROM main.accounts)";
    return {
      keepGone: (backup) => {
        if (backup.has("deleted_accounts")) {
          this.#db.exec(
            "INSERT OR IGNORE INTO main.deleted_accounts SELECT * FROM backup.deleted_accounts",
          );
        }
        if (backup.has("ended_lists")) {
          this.#db.exec("INSERT OR IGNORE INTO main.ended_lists SELECT * FROM backup.ended_lists");
        }
        // Whoever keeps the links may have been put back to an earlier day too.
        this.#db.exec("UPDATE main.deleted_accounts SET links_ended = 0");
        const gone = `SELECT email FROM main.accounts JOIN main.deleted_accounts USING (account_id)
          WHERE email NOT IN (SELECT email FROM listed_here)`;
        for (const table of ["signed_up", "waiting_addresses", "listed_addresses"]) {
          this.#db.exec(`DELETE FROM main.${table} WHERE email IN (${gone})`);
        }
        this.#db.exec(
          "DELETE FROM main.accounts WHERE account_id IN (SELECT account_id FROM main.deleted_accounts)",
        );
        this.#db.exec("DROP TABLE listed_here");
      },
      putBack: (backup) => {
        const lists = [
          "kept_link_lists",
          ...(backup.has("link_lists") ? ["backup.link_lists"] : []),
        ];
        for (const from of lists) {
          this.#db.exec(
            `INSERT INTO main.link_lists SELECT * FROM ${from} AS given ${ofAccount}
             ON CONFLICT (account_id, circle_id) DO UPDATE SET until = max(until, excluded.until)`,
          );
        }
        for (const table of ["account_orders", "told"]) {
          this.#db.exec(
            `INSERT OR IGNORE INTO main.${table} SELECT * FROM kept_${table} ${ofAccount}
             ${table === "told" ? `AND what <> '${UNUSED}'` : ""}`,
          );
        }
        if (backup.has("told")) {
          this.#db.exec(
            `INSERT OR IGNORE INTO main.told SELECT * FROM backup.told ${ofAccount}
             AND what <> '${UNUSED}'`,
          );
        }
        this.#db.exec("DELETE FROM main.account_use");
        this.countFromNow();
        for (const table of ["link_lists", "account_orders", "told"]) {
          this.#db.exec(`DROP TABLE kept_${table}`);
        }
      },
    };
  }
}
