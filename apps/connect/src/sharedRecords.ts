import type { Database } from "bun:sqlite";
import type {
  ConnectSharedRight,
  ConnectSharedSeal,
  ConnectSharedSigned,
  ConnectSharedStatement,
} from "@octant/contracts/connect-shared";
import type { SharedBook } from "@octant/domain/connect-shared-book";
import type { Clock } from "./limits.ts";
import type { LockedFile, LockedFiles } from "./lockedFiles.ts";

const DAY = 24 * 60 * 60 * 1000;
/** How long the book of a share is kept after it is over, and a card after its computer is off. */
export const SHARED_KEPT_MS = 90 * DAY;
/** As many as an answer names. */
const LISTED_MOST = 20_000;

// Of an account that goes, the books stay without it: the others in a share
// learn there that it is over, and can check that.
export const SHARED_TABLES = `
  CREATE TABLE IF NOT EXISTS shared_statements (
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    entry TEXT NOT NULL, number INTEGER NOT NULL, card TEXT NOT NULL UNIQUE,
    statement TEXT NOT NULL, off_since INTEGER,
    PRIMARY KEY (account_id, entry)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS shared_books (
    share_id TEXT PRIMARY KEY,
    owner_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
    book TEXT NOT NULL, place INTEGER NOT NULL, last TEXT NOT NULL, key_number INTEGER NOT NULL,
    begun_at INTEGER NOT NULL, changed_at INTEGER NOT NULL,
    held INTEGER NOT NULL DEFAULT 0, over_at INTEGER, stopped INTEGER NOT NULL DEFAULT 0,
    after_id TEXT, files INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX IF NOT EXISTS shared_books_by_owner ON shared_books(owner_id);
  CREATE INDEX IF NOT EXISTS shared_books_after ON shared_books(after_id);
  CREATE TABLE IF NOT EXISTS shared_people (
    share_id TEXT NOT NULL REFERENCES shared_books(share_id) ON DELETE CASCADE,
    person INTEGER NOT NULL,
    account_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
    may TEXT NOT NULL, since INTEGER NOT NULL, out_at INTEGER,
    asks_out INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (share_id, person)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS shared_people_by_account ON shared_people(account_id);
  CREATE TABLE IF NOT EXISTS shared_cards (
    share_id TEXT NOT NULL REFERENCES shared_books(share_id) ON DELETE CASCADE,
    card TEXT NOT NULL, person INTEGER NOT NULL, out_place INTEGER,
    PRIMARY KEY (share_id, card)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS shared_cards_by_card ON shared_cards(card);
  CREATE TABLE IF NOT EXISTS shared_entries (
    share_id TEXT NOT NULL REFERENCES shared_books(share_id) ON DELETE CASCADE,
    place INTEGER NOT NULL, digest TEXT NOT NULL, text TEXT NOT NULL, signature TEXT NOT NULL,
    PRIMARY KEY (share_id, place)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS shared_files (
    share_id TEXT NOT NULL REFERENCES shared_books(share_id) ON DELETE CASCADE,
    digest TEXT NOT NULL, bytes INTEGER NOT NULL, name TEXT NOT NULL, person INTEGER NOT NULL,
    sent_at INTEGER NOT NULL, is_named INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (share_id, digest)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS shared_files_unnamed ON shared_files(sent_at) WHERE is_named = 0;
  CREATE TABLE IF NOT EXISTS shared_seals (
    share_id TEXT NOT NULL REFERENCES shared_books(share_id) ON DELETE CASCADE,
    card TEXT NOT NULL, sealed_by TEXT NOT NULL, seal TEXT NOT NULL,
    PRIMARY KEY (share_id, card, sealed_by)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS shared_asks (
    share_id TEXT NOT NULL REFERENCES shared_books(share_id) ON DELETE CASCADE,
    card TEXT NOT NULL, PRIMARY KEY (share_id, card)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS shared_invitations (
    invitation TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    share_id TEXT NOT NULL REFERENCES shared_books(share_id) ON DELETE CASCADE,
    card TEXT NOT NULL, offer TEXT NOT NULL, seals TEXT NOT NULL, until INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS shared_invitations_by_account ON shared_invitations(account_id);
  CREATE INDEX IF NOT EXISTS shared_invitations_by_share ON shared_invitations(share_id);
  CREATE TABLE IF NOT EXISTS shared_answers (
    invitation TEXT NOT NULL REFERENCES shared_invitations(invitation) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    digest TEXT NOT NULL UNIQUE, answer TEXT NOT NULL, at INTEGER NOT NULL,
    is_no INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (invitation, account_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS shared_answers_by_account ON shared_answers(account_id);
  CREATE TABLE IF NOT EXISTS shared_left (
    share_id TEXT NOT NULL REFERENCES shared_books(share_id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    PRIMARY KEY (share_id, account_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS shared_left_by_account ON shared_left(account_id);
  CREATE TABLE IF NOT EXISTS shared_over (share_id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;
`;

/** The accounts that own a share here or are in one. */
export const SHARED_ACCOUNTS = `SELECT owner_id AS account_id FROM main.shared_books
  WHERE owner_id IS NOT NULL
  UNION SELECT account_id FROM main.shared_people WHERE account_id IS NOT NULL`;

/** What a share is made of, each after those that it names. */
const SHARE_NAMES = [
  "shared_books",
  "shared_people",
  "shared_cards",
  "shared_entries",
  "shared_files",
  "shared_seals",
  "shared_left",
] as const;
/** The same with what is not brought back from a backup: its invitations are over by then. */
const SHARED_NAMES = [
  "shared_statements",
  ...SHARE_NAMES,
  "shared_asks",
  "shared_invitations",
  "shared_answers",
] as const;

export interface StoredShare {
  readonly share: string;
  /** Undefined once that account is gone. */
  readonly ownerId: string | undefined;
  /** The last entry, and its digest. */
  readonly place: number;
  readonly last: string;
  readonly key: number;
  readonly begunAt: number;
  readonly changedAt: number;
  /** It came back with a backup. */
  readonly isHeld: boolean;
  /** When it was closed, or stopped without a signature. */
  readonly overAt: number | undefined;
  readonly isStopped: boolean;
  /** The one that it goes on from. */
  readonly after: string | undefined;
  /** What its texts and files take. */
  readonly bytes: number;
}

export interface StoredSharedPerson {
  readonly person: number;
  readonly may: "own" | ConnectSharedRight;
  readonly since: number;
  readonly outAt: number | undefined;
  readonly asksOut: boolean;
  /** What this person wrote there, and is kept. */
  readonly bytes: number;
}

export interface StoredSharedFile extends LockedFile {
  readonly digest: string;
  readonly person: number;
  /** Whether an entry names it. */
  readonly isNamed: boolean;
}

export interface StoredInvitationSeal {
  readonly card: string;
  readonly sealedBy: string;
  readonly sealed: string;
}
export interface StoredInvitation {
  readonly invitation: string;
  readonly accountId: string;
  readonly share: string;
  readonly card: string;
  readonly offer: string;
  readonly seals: ReadonlyArray<StoredInvitationSeal>;
  readonly until: number;
}

export interface StoredSharedAnswer {
  readonly invitation: string;
  readonly accountId: string;
  /** The digest of what was sent. */
  readonly digest: string;
  readonly answer: string;
  readonly at: number;
  readonly isNo: boolean;
}

export interface StoredStatement {
  readonly accountId: string;
  /** The card's name. */
  readonly card: string;
  readonly statement: ConnectSharedStatement;
}

/** A share as a computer of somebody's who owns it or is in it hears of it. */
export interface SharedListing extends StoredShare {
  readonly person: number;
  readonly may: StoredSharedPerson["may"];
  readonly outAt: number | undefined;
  readonly asksOut: boolean;
  /** Whether the computer's card is in, was, or never came. */
  readonly card: "in" | "never" | { readonly outPlace: number };
}

/** What one entry changes beside the book. */
export interface SharedChange {
  readonly signed: ConnectSharedSigned;
  readonly place: number;
  readonly digest: string;
  /** Who wrote it. */
  readonly person: number;
  /** Somebody new in it, and whose account that is. */
  readonly gives?: {
    readonly person: number;
    readonly accountId: string;
    readonly may: StoredSharedPerson["may"];
  };
  /** The answer that it follows, whose invitation is over with it. */
  readonly answer?: string | undefined;
  /** Cards that are in from now on, and whose. */
  readonly comes?: { readonly person: number; readonly cards: ReadonlyArray<string> };
  readonly goes?: ReadonlyArray<string>;
  readonly right?: { readonly person: number; readonly may: ConnectSharedRight };
  /** Who is out by it. */
  readonly out?: { readonly person: number; readonly isOwnDoing: boolean };
  /** The digests of the files that it names. */
  readonly files?: ReadonlyArray<string>;
}

interface BookRow {
  readonly share_id: string;
  readonly owner_id: string | null;
  readonly place: number;
  readonly last: string;
  readonly key_number: number;
  readonly begun_at: number;
  readonly changed_at: number;
  readonly held: number;
  readonly over_at: number | null;
  readonly stopped: number;
  readonly after_id: string | null;
  readonly bytes: number;
}
/** All but the book itself, which is long. */
const BOOK_COLUMNS = `shared_books.share_id, owner_id, place, last, key_number, begun_at,
  changed_at, held, over_at, stopped, after_id, shared_books.bytes`;
const shareOf = (row: BookRow): StoredShare => ({
  share: row.share_id,
  ownerId: row.owner_id ?? undefined,
  place: row.place,
  last: row.last,
  key: row.key_number,
  begunAt: row.begun_at,
  changedAt: row.changed_at,
  isHeld: row.held === 1,
  overAt: row.over_at ?? undefined,
  isStopped: row.stopped === 1,
  after: row.after_id ?? undefined,
  bytes: row.bytes,
});

interface PersonRow {
  readonly person: number;
  readonly may: string;
  readonly since: number;
  readonly out_at: number | null;
  readonly asks_out: number;
  readonly bytes: number;
}
const personOf = (row: PersonRow): StoredSharedPerson => ({
  person: row.person,
  may: row.may as StoredSharedPerson["may"],
  since: row.since,
  outAt: row.out_at ?? undefined,
  asksOut: row.asks_out === 1,
  bytes: row.bytes,
});

interface FileRow {
  readonly digest: string;
  readonly bytes: number;
  readonly name: string;
  readonly person: number;
  readonly is_named: number;
}
const fileOf = (row: FileRow): StoredSharedFile => ({
  digest: row.digest,
  bytes: row.bytes,
  name: row.name,
  person: row.person,
  isNamed: row.is_named === 1,
});

interface InvitationRow {
  readonly invitation: string;
  readonly account_id: string;
  readonly share_id: string;
  readonly card: string;
  readonly offer: string;
  readonly seals: string;
  readonly until: number;
}
const invitationOf = (row: InvitationRow): StoredInvitation => ({
  invitation: row.invitation,
  accountId: row.account_id,
  share: row.share_id,
  card: row.card,
  offer: row.offer,
  seals: JSON.parse(row.seals) as ReadonlyArray<StoredInvitationSeal>,
  until: row.until,
});

interface AnswerRow {
  readonly invitation: string;
  readonly account_id: string;
  readonly digest: string;
  readonly answer: string;
  readonly at: number;
  readonly is_no: number;
}
const answerOf = (row: AnswerRow): StoredSharedAnswer => ({
  invitation: row.invitation,
  accountId: row.account_id,
  digest: row.digest,
  answer: row.answer,
  at: row.at,
  isNo: row.is_no === 1,
});

/** Those that are not over, and that no other goes on from which is not over either. */
const OPEN = `over_at IS NULL AND NOT EXISTS (SELECT 1 FROM shared_books AS next
  WHERE next.after_id = shared_books.share_id AND next.over_at IS NULL)`;
const IN = "shared_books JOIN shared_people USING (share_id)";

/**
 * What the service knows of every artifact that people share: each book as it
 * was written, what it says up to its last entry, and which account each
 * person in it is. The locked files are beside it, on the disk.
 */
export class SharedRecords {
  readonly #db: Database;
  readonly #clock: Clock;
  readonly disk: LockedFiles;

  constructor(db: Database, disk: LockedFiles, clock: Clock) {
    this.#db = db;
    this.disk = disk;
    this.#clock = clock;
  }

  /** Whether the operator lets new shares, people and versions in. */
  takes(): boolean {
    return (
      this.#db.query("SELECT 1 FROM meta WHERE key = 'sharing' AND value = 'on'").get() !== null
    );
  }

  setTakes(takes: boolean): void {
    this.#db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('sharing', ?)")
      .run(takes ? "on" : "off");
  }

  /** Whom to write to about misuse of a shared artifact, if the operator set it. */
  reportTo(): string | undefined {
    const row = this.#db
      .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'sharing-report-to'")
      .get();
    const raw = row?.value.trim();
    return raw === undefined || raw === "" ? undefined : raw;
  }

  setReportTo(contact: string | undefined): void {
    if (contact === undefined || contact.trim() === "") {
      this.#db.query("DELETE FROM meta WHERE key = 'sharing-report-to'").run();
      return;
    }
    this.#db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('sharing-report-to', ?)")
      .run(contact.trim());
  }

  /** All that `act` writes, or nothing of it where that throws. */
  together<A>(act: () => A): A {
    return this.#db.transaction(act)();
  }

  #number(sql: string, ...given: ReadonlyArray<string | number>): number {
    return this.#db.query<{ number: number }, (string | number)[]>(sql).get(...given)?.number ?? 0;
  }

  #count(from: string, ...given: ReadonlyArray<string>): number {
    return this.#number(`SELECT count(*) AS number FROM ${from}`, ...given);
  }

  // The cards of an account's computers.

  statement(accountId: string, entry: string): StoredStatement | undefined {
    return this.#statements("account_id = ? AND entry = ?", accountId, entry)[0];
  }

  statements(accountId: string): ReadonlyArray<StoredStatement> {
    return this.#statements("account_id = ? ORDER BY rowid", accountId);
  }

  /** Whoever stated that card, which one computer of one account alone can. */
  statementOf(card: string): StoredStatement | undefined {
    return this.#statements("card = ?", card)[0];
  }

  #statements(where: string, ...given: ReadonlyArray<string>): ReadonlyArray<StoredStatement> {
    return this.#db
      .query<{ account_id: string; card: string; statement: string }, string[]>(
        `SELECT account_id, card, statement FROM shared_statements WHERE ${where}`,
      )
      .all(...given)
      .map((row) => ({
        accountId: row.account_id,
        card: row.card,
        statement: JSON.parse(row.statement) as ConnectSharedStatement,
      }));
  }

  /** In place of an earlier one for the same acceptance. */
  setStatement({ accountId, card, statement }: StoredStatement): void {
    this.#db
      .query(
        `INSERT INTO shared_statements (account_id, entry, number, card, statement)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (account_id, entry) DO UPDATE SET number = excluded.number,
           card = excluded.card, statement = excluded.statement, off_since = NULL`,
      )
      .run(accountId, statement.entry, statement.number, card, JSON.stringify(statement));
  }

  /** Forgets those whose computers have been off the list for so long that nothing asks for them. */
  sweepStatements(entriesIn: (accountId: string) => ReadonlySet<string>): void {
    const now = this.#clock();
    const accounts = this.#db
      .query<{ account_id: string }, []>("SELECT DISTINCT account_id FROM shared_statements")
      .all();
    const comes = this.#db.query(
      "UPDATE shared_statements SET off_since = NULL WHERE account_id = ? AND entry = ?",
    );
    const goes = this.#db.query(
      `UPDATE shared_statements SET off_since = ?
       WHERE account_id = ? AND entry = ? AND off_since IS NULL`,
    );
    for (const { account_id: accountId } of accounts) {
      const entries = entriesIn(accountId);
      for (const { statement } of this.statements(accountId)) {
        if (entries.has(statement.entry)) comes.run(accountId, statement.entry);
        else goes.run(now, accountId, statement.entry);
      }
    }
    this.#db.query("DELETE FROM shared_statements WHERE off_since <= ?").run(now - SHARED_KEPT_MS);
  }

  // The shares.

  share(share: string): StoredShare | undefined {
    const row = this.#db
      .query<BookRow, [string]>(`SELECT ${BOOK_COLUMNS} FROM shared_books WHERE share_id = ?`)
      .get(share);
    return row === null ? undefined : shareOf(row);
  }

  /** What the rules say of it up to its last entry. */
  book(share: string): SharedBook | undefined {
    const row = this.#db
      .query<{ book: string }, [string]>("SELECT book FROM shared_books WHERE share_id = ?")
      .get(share);
    return row === null ? undefined : (JSON.parse(row.book) as SharedBook);
  }

  /** How long that is, which reading it takes time by. */
  bookLength(share: string): number {
    return this.#number(
      "SELECT length(book) AS number FROM shared_books WHERE share_id = ?",
      share,
    );
  }

  /** Whether it is over, and nothing but its name is left. */
  isForgotten(share: string): boolean {
    return this.#db.query("SELECT 1 FROM shared_over WHERE share_id = ?").get(share) !== null;
  }

  /** Whether another that is not over goes on from it. */
  isGoneOnFrom(share: string): boolean {
    return this.#count("shared_books WHERE after_id = ? AND over_at IS NULL", share) > 0;
  }

  /** Open shares that directly go on from `share`. */
  openSuccessorsOf(share: string): ReadonlyArray<string> {
    return this.#db
      .query<{ share_id: string }, [string]>(
        "SELECT share_id FROM shared_books WHERE after_id = ? AND over_at IS NULL",
      )
      .all(share)
      .map((row) => row.share_id);
  }

  /** An account in a share, by the last time that it was let in there. */
  personOf(share: string, accountId: string): StoredSharedPerson | undefined {
    const row = this.#db
      .query<PersonRow, [string, string]>(
        `SELECT * FROM shared_people WHERE share_id = ? AND account_id = ?
         ORDER BY person DESC LIMIT 1`,
      )
      .get(share, accountId);
    return row === null ? undefined : personOf(row);
  }

  /** The account of one person number in a share, if still kept. */
  accountOf(share: string, person: number): string | undefined {
    const row = this.#db
      .query<{ account_id: string | null }, [string, number]>(
        "SELECT account_id FROM shared_people WHERE share_id = ? AND person = ?",
      )
      .get(share, person);
    return row?.account_id ?? undefined;
  }

  /** The accounts that are in it, the owner's among them. */
  accountsIn(share: string): ReadonlyArray<string> {
    return this.#db
      .query<{ account_id: string }, [string]>(
        `SELECT account_id FROM shared_people
         WHERE share_id = ? AND out_at IS NULL AND account_id IS NOT NULL`,
      )
      .all(share)
      .map((row) => row.account_id);
  }

  /** The addresses of those in it, and of those that were and whose account is still there. */
  addresses(share: string): ReadonlyArray<{
    readonly person: number;
    readonly accountId: string;
    readonly email: string;
  }> {
    return this.#db
      .query<{ person: number; accountId: string; email: string }, [string]>(
        `SELECT person, account_id AS accountId, email
         FROM shared_people JOIN accounts USING (account_id) WHERE share_id = ? ORDER BY person`,
      )
      .all(share);
  }

  /** Who a card is there, as far as it is of that account, and the entry that it is out since. */
  card(
    share: string,
    card: string,
    accountId: string,
  ): { readonly person: number; readonly outPlace: number | undefined } | undefined {
    const row = this.#db
      .query<{ person: number; out_place: number | null }, [string, string, string]>(
        `SELECT person, out_place FROM shared_cards JOIN shared_people USING (share_id, person)
         WHERE share_id = ? AND card = ? AND account_id = ?`,
      )
      .get(share, card, accountId);
    return row === null ? undefined : { person: row.person, outPlace: row.out_place ?? undefined };
  }

  cardsIn(share: string, person: number): ReadonlyArray<string> {
    return this.#db
      .query<{ card: string }, [string, number]>(
        `SELECT card FROM shared_cards WHERE share_id = ? AND person = ? AND out_place IS NULL
         ORDER BY rowid`,
      )
      .all(share, person)
      .map((row) => row.card);
  }

  /** Whose a card is that is in, as a guest's, in a share of this owner's that is not over. */
  guestOf(ownerId: string, card: string): string | undefined {
    return this.#db
      .query<{ account_id: string }, [string, string]>(
        `SELECT account_id FROM shared_cards JOIN shared_people USING (share_id, person)
           JOIN shared_books USING (share_id)
         WHERE card = ? AND out_place IS NULL AND person > 0 AND account_id IS NOT NULL
           AND owner_id = ? AND over_at IS NULL LIMIT 1`,
      )
      .get(card, ownerId)?.account_id;
  }

  /** Whether somebody left it by themselves, or one that it goes on from. */
  hasLeft(share: string, accountId: string): boolean {
    return (
      this.#db
        .query("SELECT 1 FROM shared_left WHERE share_id = ? AND account_id = ?")
        .get(share, accountId) !== null
    );
  }

  /** Whether an unexpired invitation is currently open for this share. */
  hasOpenInvitation(share: string): boolean {
    return (
      this.#db
        .query("SELECT 1 FROM shared_invitations WHERE share_id = ? AND until > ? LIMIT 1")
        .get(share, this.#clock()) !== null
    );
  }

  /** Every share that an account owns or is in, and then those that are over for it, the last first. */
  listings(accountId: string, card: string | undefined): ReadonlyArray<SharedListing> {
    type Row = BookRow &
      Pick<PersonRow, "person" | "may" | "out_at" | "asks_out"> & {
        readonly card: string | null;
        readonly out_place: number | null;
      };
    return this.#db
      .query<Row, [string, string, number, number]>(
        `SELECT ${BOOK_COLUMNS}, latest.person, latest.may, latest.out_at, latest.asks_out,
           own.card, own.out_place
         FROM (SELECT share_id, max(person) AS person FROM shared_people
           WHERE account_id = ?1 GROUP BY share_id) AS its
         JOIN shared_people AS latest USING (share_id, person)
         JOIN shared_books USING (share_id)
         LEFT JOIN shared_cards AS own ON own.share_id = its.share_id AND own.card = ?2
           AND EXISTS (SELECT 1 FROM shared_people AS whose WHERE whose.share_id = own.share_id
             AND whose.person = own.person AND whose.account_id = ?1)
         WHERE latest.out_at IS NULL OR latest.out_at > ?3
         ORDER BY coalesce(over_at, latest.out_at) IS NOT NULL,
           coalesce(over_at, latest.out_at) DESC, shared_books.rowid
         LIMIT ?4`,
      )
      .all(accountId, card ?? "", this.#clock() - SHARED_KEPT_MS, LISTED_MOST)
      .map((row) => ({
        ...shareOf(row),
        person: row.person,
        may: row.may as SharedListing["may"],
        outAt: row.out_at ?? undefined,
        asksOut: row.asks_out === 1,
        card:
          row.card === null ? "never" : row.out_place === null ? "in" : { outPlace: row.out_place },
      }));
  }

  /** Each time that an account began a share or was let in to one, as long as its book is kept. */
  partsOf(accountId: string): ReadonlyArray<
    StoredSharedPerson & {
      readonly share: string;
      readonly overAt: number | undefined;
      /** What the whole share takes. */
      readonly shareBytes: number;
    }
  > {
    return this.#db
      .query<PersonRow & { share_id: string; over_at: number | null; whole: number }, [string]>(
        `SELECT shared_people.*, over_at, shared_books.bytes AS whole FROM ${IN}
         WHERE account_id = ? ORDER BY since`,
      )
      .all(accountId)
      .map((row) => ({
        ...personOf(row),
        share: row.share_id,
        overAt: row.over_at ?? undefined,
        shareBytes: row.whole,
      }));
  }

  /** The shares that an account left by itself, and those that went on from one of them. */
  leftBy(accountId: string): ReadonlyArray<string> {
    return this.#db
      .query<{ share_id: string }, [string]>(
        "SELECT share_id FROM shared_left WHERE account_id = ? ORDER BY rowid",
      )
      .all(accountId)
      .map((row) => row.share_id);
  }

  /** People in the open shares of an owner whose account is gone, or who asked to be out. */
  leaves(ownerId: string): ReadonlyMap<string, ReadonlyArray<number>> {
    return byShare(
      this.#db
        .query<{ share_id: string; what: number }, [string, number]>(
          `SELECT share_id, person AS what FROM ${IN}
           WHERE owner_id = ? AND over_at IS NULL AND person > 0 AND out_at IS NULL
             AND (asks_out = 1 OR account_id IS NULL) LIMIT ?`,
        )
        .all(ownerId, LISTED_MOST),
    );
  }

  // How many and how much.

  /** The open ones that an account owns, without those that another goes on from. */
  countOwned(ownerId: string): number {
    return this.#count(`shared_books WHERE owner_id = ? AND ${OPEN}`, ownerId);
  }

  /** All that are kept of an owner, those that are over among them. */
  countKept(ownerId: string): number {
    return this.#count("shared_books WHERE owner_id = ?", ownerId);
  }

  /**
   * The open ones that somebody is in as a guest, of one owner or of anybody.
   * A predecessor is discounted only once this guest is already in its open
   * successor (or during the exact `give` transferring this guest into it), so
   * opening an empty successor never frees a slot for an unrelated share.
   */
  countIn(accountId: string, ownerId?: string, replacingShareId?: string): number {
    const base = `${IN} WHERE shared_people.account_id = ? AND shared_people.person > 0 AND shared_people.out_at IS NULL AND shared_books.over_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM shared_books AS next
        JOIN shared_people AS np ON np.share_id = next.share_id
        WHERE next.after_id = shared_books.share_id
          AND next.over_at IS NULL
          AND np.account_id = shared_people.account_id
          AND np.person > 0
          AND np.out_at IS NULL
      )`;
    const params: string[] = [accountId];
    let where = base;
    if (ownerId !== undefined) {
      where += " AND shared_books.owner_id = ?";
      params.push(ownerId);
    }
    if (replacingShareId !== undefined) {
      where += " AND shared_books.share_id != ?";
      params.push(replacingShareId);
    }
    return this.#count(where, ...params);
  }

  /** How many shares know an account at all, which listing them takes time by. */
  countWith(accountId: string): number {
    return this.#count("shared_people WHERE account_id = ?", accountId);
  }

  /** The accounts that an owner shares with, each once. */
  guestsOf(ownerId: string): ReadonlySet<string> {
    const rows = this.#db
      .query<{ account_id: string }, [string]>(
        `SELECT DISTINCT account_id FROM ${IN}
         WHERE owner_id = ? AND over_at IS NULL AND person > 0 AND out_at IS NULL
           AND account_id IS NOT NULL`,
      )
      .all(ownerId);
    return new Set(rows.map((row) => row.account_id));
  }

  /** Total bytes of stored files currently held by one share (freed when that share closes). */
  shareFileBytes(share: string): number {
    return this.#number(
      "SELECT coalesce(sum(bytes), 0) AS number FROM shared_files WHERE share_id = ?",
      share,
    );
  }

  /** What an account's shares take: every text and file in them, whoever wrote it. */
  space(ownerId: string): { readonly bytes: number; readonly files: number } {
    return this.#space("WHERE owner_id = ?", ownerId);
  }

  spaceOfAll(): { readonly bytes: number; readonly files: number } {
    return this.#space("");
  }

  #space(where: string, ...given: ReadonlyArray<string>) {
    const sums = "coalesce(sum(bytes), 0) AS bytes, coalesce(sum(files), 0) AS files";
    return (
      this.#db
        .query<{ bytes: number; files: number }, string[]>(
          `SELECT ${sums} FROM shared_books ${where}`,
        )
        .get(...given) ?? { bytes: 0, files: 0 }
    );
  }

  /** The bytes of each account that owns any. */
  bytesByOwner(): ReadonlyMap<string, number> {
    const rows = this.#db
      .query<{ owner_id: string; bytes: number }, []>(
        `SELECT owner_id, sum(bytes) AS bytes FROM shared_books
         WHERE owner_id IS NOT NULL GROUP BY owner_id`,
      )
      .all();
    return new Map(rows.map((row) => [row.owner_id, row.bytes]));
  }

  /** How many shares there are that are not over, and how many of them came with a backup. */
  counts(): { readonly open: number; readonly held: number } {
    const open = "shared_books WHERE over_at IS NULL";
    return { open: this.#count(open), held: this.#count(`${open} AND held = 1`) };
  }

  /** What others than its owner wrote in all of an account's shares, and one of them alone. */
  bytesOfOthers(
    ownerId: string,
    accountId: string,
  ): { readonly all: number; readonly one: number } {
    const all = `SELECT coalesce(sum(shared_people.bytes), 0) AS number FROM ${IN}
      WHERE owner_id = ? AND person > 0`;
    return {
      all: this.#number(all, ownerId),
      one: this.#number(`${all} AND account_id = ?`, ownerId, accountId),
    };
  }

  // Reading a book.

  /** The digest of one entry. */
  digestAt(share: string, place: number): string | undefined {
    return this.#db
      .query<{ digest: string }, [string, number]>(
        "SELECT digest FROM shared_entries WHERE share_id = ? AND place = ?",
      )
      .get(share, place)?.digest;
  }

  /** Those past a place and up to another. Whoever has enough of them stops. */
  *entries(share: string, after: number, until: number): Generator<ConnectSharedSigned> {
    yield* this.#db
      .query<ConnectSharedSigned, [string, number, number]>(
        `SELECT text, signature FROM shared_entries
         WHERE share_id = ? AND place > ? AND place <= ? ORDER BY place`,
      )
      .iterate(share, after, until);
  }

  // Seals.

  /** The present key for a card, from each that sealed it. */
  sealsFor(
    share: string,
    card: string,
  ): ReadonlyArray<{ readonly by: string; readonly seal: ConnectSharedSeal }> {
    return this.#db
      .query<{ sealed_by: string; seal: string }, [string, string]>(
        `SELECT sealed_by, seal FROM shared_seals WHERE share_id = ? AND card = ?
         ORDER BY rowid LIMIT 1000`,
      )
      .all(share, card)
      .map((row) => ({ by: row.sealed_by, seal: JSON.parse(row.seal) as ConnectSharedSeal }));
  }

  /** A card for which none of them opens. */
  ask(share: string, card: string): void {
    this.#db
      .query("INSERT OR IGNORE INTO shared_asks (share_id, card) VALUES (?, ?)")
      .run(share, card);
  }

  hasAsked(share: string, card: string): boolean {
    return (
      this.#db
        .query("SELECT 1 FROM shared_asks WHERE share_id = ? AND card = ?")
        .get(share, card) !== null
    );
  }

  /** Those that asked in the shares that a card is in, and that have none from this one yet. */
  asksFor(by: string): ReadonlyMap<string, ReadonlyArray<string>> {
    return byShare(
      this.#db
        .query<{ share_id: string; what: string }, [string, number]>(
          `SELECT asked.share_id, asked.card AS what FROM shared_asks AS asked
             JOIN shared_cards AS own ON own.share_id = asked.share_id AND own.card = ?1
           WHERE own.out_place IS NULL AND asked.card <> ?1
             AND NOT EXISTS (SELECT 1 FROM shared_seals AS held
               WHERE held.share_id = asked.share_id AND held.card = asked.card
                 AND held.sealed_by = ?1)
           ORDER BY asked.rowid LIMIT ?2`,
        )
        .all(by, LISTED_MOST),
    );
  }

  addSeal(share: string, by: string, seal: ConnectSharedSeal): void {
    this.together(() => {
      this.#putSeal(share, by, seal);
      this.#db
        .query("DELETE FROM shared_asks WHERE share_id = ? AND card = ?")
        .run(share, seal.card);
    });
  }

  #putSeal(share: string, by: string, seal: ConnectSharedSeal): void {
    this.#db
      .query(
        "INSERT OR REPLACE INTO shared_seals (share_id, card, sealed_by, seal) VALUES (?, ?, ?, ?)",
      )
      .run(share, seal.card, by, JSON.stringify(seal));
  }

  // Files.

  file(share: string, digest: string): StoredSharedFile | undefined {
    const row = this.#db
      .query<FileRow, [string, string]>(
        "SELECT * FROM shared_files WHERE share_id = ? AND digest = ?",
      )
      .get(share, digest);
    return row === null ? undefined : fileOf(row);
  }

  files(share: string): ReadonlyArray<StoredSharedFile> {
    return this.#db
      .query<FileRow, [string]>("SELECT * FROM shared_files WHERE share_id = ?")
      .all(share)
      .map(fileOf);
  }

  /** Its bytes are on the disk already. No entry names it yet. */
  putFile(share: string, file: Omit<StoredSharedFile, "isNamed">): void {
    const { bytes, digest, name, person } = file;
    this.together(() => {
      this.#db
        .query(
          `INSERT INTO shared_files (share_id, digest, bytes, name, person, sent_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(share, digest, bytes, name, person, this.#clock());
      this.#weigh(share, person, bytes, 1);
    });
  }

  /** One whose bytes were lost, and that somebody sent again. */
  replaceFile(share: string, digest: string, name: string): void {
    this.#db
      .query("UPDATE shared_files SET name = ? WHERE share_id = ? AND digest = ?")
      .run(name, share, digest);
  }

  /** Counts what somebody wrote, or what of theirs went. */
  #weigh(share: string, person: number, bytes: number, files = 0): void {
    this.#db
      .query("UPDATE shared_books SET bytes = bytes + ?, files = files + ? WHERE share_id = ?")
      .run(bytes, files, share);
    this.#db
      .query("UPDATE shared_people SET bytes = bytes + ? WHERE share_id = ? AND person = ?")
      .run(bytes, share, person);
  }

  #dropFiles(share: string, files: ReadonlyArray<StoredSharedFile>): void {
    const one = this.#db.query("DELETE FROM shared_files WHERE share_id = ? AND digest = ?");
    for (const { bytes, digest, person } of files) {
      one.run(share, digest);
      this.#weigh(share, person, -bytes, -1);
    }
  }

  /** Files that no entry named for so long, which go. Answers what they are on the disk. */
  dropUnnamed(
    olderThanMs: number,
  ): ReadonlyArray<{ readonly share: string; readonly name: string }> {
    return this.together(() => {
      const rows = this.#db
        .query<FileRow & { share_id: string }, [number]>(
          "SELECT * FROM shared_files WHERE is_named = 0 AND sent_at <= ?",
        )
        .all(this.#clock() - olderThanMs);
      for (const row of rows) this.#dropFiles(row.share_id, [fileOf(row)]);
      return rows.map(({ name, share_id: share }) => ({ share, name }));
    });
  }

  // Writing in a book. All of this is done together.

  /** A share whose first entry comes next. Whoever left the one before has left this too. */
  begin(share: string, ownerId: string, after: string | undefined): void {
    const now = this.#clock();
    this.#db
      .query(
        `INSERT INTO shared_books
           (share_id, owner_id, book, place, last, key_number, begun_at, changed_at, after_id)
         VALUES (?, ?, '', 0, '', 0, ?, ?, ?)`,
      )
      .run(share, ownerId, now, now, after ?? null);
    if (after === undefined) return;
    this.#db
      .query("INSERT INTO shared_left SELECT ?, account_id FROM shared_left WHERE share_id = ?")
      .run(share, after);
  }

  /** One entry, that was checked, and what it changes beside the book. */
  add(share: string, change: SharedChange): void {
    const { answer, comes, digest, files, gives, goes, out, person, place, right } = change;
    const now = this.#clock();
    if (gives !== undefined) {
      this.#db
        .query(
          `INSERT INTO shared_people (share_id, person, account_id, may, since)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(share, gives.person, gives.accountId, gives.may, now);
      // They said yes to it now, whatever was before.
      this.#db
        .query("DELETE FROM shared_left WHERE share_id = ? AND account_id = ?")
        .run(share, gives.accountId);
    }
    if (answer !== undefined) {
      this.#db
        .query(
          `DELETE FROM shared_invitations WHERE invitation IN
             (SELECT invitation FROM shared_answers WHERE digest = ?)`,
        )
        .run(answer);
    }
    const { signature, text } = change.signed;
    this.#db
      .query(
        `INSERT INTO shared_entries (share_id, place, digest, text, signature)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(share, place, digest, text, signature);
    this.#weigh(share, person, sharedLengthOf(change.signed));
    for (const card of comes?.cards ?? []) {
      this.#db
        .query(
          `INSERT INTO shared_cards (share_id, card, person) VALUES (?, ?, ?)
           ON CONFLICT (share_id, card) DO UPDATE SET person = excluded.person, out_place = NULL`,
        )
        .run(share, card, comes?.person ?? 0);
    }
    for (const card of goes ?? []) this.#cardGoes(share, card, place);
    if (right !== undefined) {
      this.#db
        .query("UPDATE shared_people SET may = ? WHERE share_id = ? AND person = ?")
        .run(right.may, share, right.person);
    }
    if (out !== undefined) {
      this.#db
        .query("UPDATE shared_people SET out_at = ? WHERE share_id = ? AND person = ?")
        .run(now, share, out.person);
      if (out.isOwnDoing) this.#leaves(share, out.person);
    }
    const names = this.#db.query(
      "UPDATE shared_files SET is_named = 1 WHERE share_id = ? AND digest = ?",
    );
    for (const file of files ?? []) names.run(share, file);
  }

  /** What was sealed to it goes, and each invitation that it could read. */
  #cardGoes(share: string, card: string, place: number): void {
    this.#db
      .query("UPDATE shared_cards SET out_place = ? WHERE share_id = ? AND card = ?")
      .run(place, share, card);
    this.#db.query("DELETE FROM shared_seals WHERE share_id = ? AND card = ?").run(share, card);
    this.#db.query("DELETE FROM shared_asks WHERE share_id = ? AND card = ?").run(share, card);
    this.#db
      .query(
        `DELETE FROM shared_invitations WHERE share_id = ?1 AND (card = ?2 OR EXISTS (
           SELECT 1 FROM json_each(seals) WHERE json_extract(value, '$.card') = ?2))`,
      )
      .run(share, card);
  }

  #leaves(share: string, person: number): void {
    this.#db
      .query(
        `INSERT OR IGNORE INTO shared_left SELECT share_id, account_id FROM shared_people
         WHERE share_id = ? AND person = ? AND account_id IS NOT NULL`,
      )
      .run(share, person);
  }

  /**
   * What the book says after all of them, and the seals of its present key.
   * `keeps` are the files that a version shows which is kept. Answers the names
   * on the disk of those that go.
   */
  finish(
    after: SharedBook,
    seals: ReadonlyArray<{ readonly by: string; readonly seal: ConnectSharedSeal }>,
    keeps: { readonly has: (digest: string) => boolean },
  ): ReadonlyArray<string> {
    const { key, last, place, share } = after;
    const before = this.share(share);
    this.#db
      .query(
        `UPDATE shared_books SET book = ?, place = ?, last = ?, key_number = ?, changed_at = ?
         WHERE share_id = ?`,
      )
      .run(JSON.stringify(after), place, last, key.number, this.#clock(), share);
    if (before?.key !== key.number) {
      this.#db.query("DELETE FROM shared_seals WHERE share_id = ?").run(share);
      this.#db.query("DELETE FROM shared_asks WHERE share_id = ?").run(share);
    }
    for (const { by, seal } of seals) this.#putSeal(share, by, seal);
    if (after.closed !== undefined) return this.#over(share, false);
    const gone = this.files(share).filter(({ digest, isNamed }) => isNamed && !keeps.has(digest));
    this.#dropFiles(share, gone);
    return gone.map(({ name }) => name);
  }

  // Invitations.

  invitation(name: string): StoredInvitation | undefined {
    const row = this.#db
      .query<InvitationRow, [string, number]>(
        "SELECT * FROM shared_invitations WHERE invitation = ? AND until > ?",
      )
      .get(name, this.#clock());
    return row === null ? undefined : invitationOf(row);
  }

  /** Those that an account made and that can still be answered. */
  invitations(accountId: string): ReadonlyArray<StoredInvitation> {
    return this.#db
      .query<InvitationRow, [string, number]>(
        "SELECT * FROM shared_invitations WHERE account_id = ? AND until > ? ORDER BY rowid",
      )
      .all(accountId, this.#clock())
      .map(invitationOf);
  }

  addInvitation(invitation: StoredInvitation): void {
    const { accountId, card, offer, seals, share, until } = invitation;
    this.#db
      .query(
        `INSERT INTO shared_invitations (invitation, account_id, share_id, card, offer, seals, until)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(invitation.invitation, accountId, share, card, offer, JSON.stringify(seals), until);
  }

  removeInvitation(name: string): void {
    this.#db.query("DELETE FROM shared_invitations WHERE invitation = ?").run(name);
  }

  answers(invitation: string): ReadonlyArray<StoredSharedAnswer> {
    return this.#db
      .query<AnswerRow, [string]>(
        "SELECT * FROM shared_answers WHERE invitation = ? ORDER BY rowid",
      )
      .all(invitation)
      .map(answerOf);
  }

  /** The one that a digest names, while its invitation can be answered. */
  answer(digest: string): StoredSharedAnswer | undefined {
    const row = this.#db
      .query<AnswerRow, [string, number]>(
        `SELECT shared_answers.* FROM shared_answers JOIN shared_invitations USING (invitation)
         WHERE digest = ? AND until > ?`,
      )
      .get(digest, this.#clock());
    return row === null ? undefined : answerOf(row);
  }

  /** What an account answered to others, with whose invitation each is. */
  answersBy(
    accountId: string,
  ): ReadonlyArray<StoredSharedAnswer & { readonly until: number; readonly email: string }> {
    return this.#db
      .query<AnswerRow & { until: number; email: string }, [string, number]>(
        `SELECT shared_answers.*, until, email FROM shared_answers
           JOIN shared_invitations USING (invitation)
           JOIN accounts ON accounts.account_id = shared_invitations.account_id
         WHERE shared_answers.account_id = ? AND until > ? ORDER BY at`,
      )
      .all(accountId, this.#clock())
      .map((row) => ({ ...answerOf(row), until: row.until, email: row.email }));
  }

  addAnswer(given: Omit<StoredSharedAnswer, "at" | "isNo">): void {
    this.#db
      .query(
        `INSERT INTO shared_answers (invitation, account_id, digest, answer, at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(given.invitation, given.accountId, given.digest, given.answer, this.#clock());
  }

  /** It stays with the invitation, so that the same person does not ask by that again. */
  refuseAnswer(digest: string): void {
    this.#db.query("UPDATE shared_answers SET is_no = 1 WHERE digest = ?").run(digest);
  }

  // How one ends.

  /** Somebody asked the service itself to be out. A computer of the owner's signs that. */
  askOut(share: string, person: number): void {
    this.together(() => {
      this.#db
        .query("UPDATE shared_people SET asks_out = 1 WHERE share_id = ? AND person = ?")
        .run(share, person);
      this.#leaves(share, person);
    });
  }

  /** Without a signature. False when it was over already, or is not here. */
  stop(share: string): boolean {
    return this.together(() => {
      const held = this.share(share);
      if (held === undefined || held.overAt !== undefined) return false;
      this.#over(share, true);
      return true;
    });
  }

  /** Keeps the book and nothing beside it, and answers what its files are on the disk. */
  #over(share: string, isStopped: boolean): ReadonlyArray<string> {
    const files = this.files(share);
    this.#dropFiles(share, files);
    for (const table of ["shared_seals", "shared_asks", "shared_invitations"]) {
      this.#db.query(`DELETE FROM ${table} WHERE share_id = ?`).run(share);
    }
    this.#db
      .query("UPDATE shared_books SET over_at = ?, stopped = ? WHERE share_id = ?")
      .run(this.#clock(), isStopped ? 1 : 0, share);
    return files.map(({ name }) => name);
  }

  /** Before an account goes, what it owns is stopped. Answers which shares those are. */
  stopAllOf(ownerId: string): ReadonlyArray<string> {
    return this.#db
      .query<{ share_id: string }, [string]>(
        "SELECT share_id FROM shared_books WHERE owner_id = ? AND over_at IS NULL",
      )
      .all(ownerId)
      .map((row) => row.share_id)
      .filter((share) => this.stop(share));
  }

  /** Ends invitations whose time is up, and of a share that was over for so long leaves only its name. */
  sweep(): void {
    const now = this.#clock();
    this.together(() => {
      this.#db.query("DELETE FROM shared_invitations WHERE until <= ?").run(now);
      const over = this.#db
        .query<{ share_id: string }, [number]>(
          "SELECT share_id FROM shared_books WHERE over_at <= ?",
        )
        .all(now - SHARED_KEPT_MS);
      for (const { share_id: share } of over) {
        this.#db.query("INSERT OR IGNORE INTO shared_over (share_id) VALUES (?)").run(share);
        this.#db.query("DELETE FROM shared_books WHERE share_id = ?").run(share);
      }
    });
  }

  // The disk beside it, and a restore.

  /** The shares that may have files on the disk. */
  open(): ReadonlyArray<string> {
    return this.#db
      .query<{ share_id: string }, []>("SELECT share_id FROM shared_books WHERE over_at IS NULL")
      .all()
      .map((row) => row.share_id);
  }

  /**
   * Takes everything out of the way of a restore, inside its transaction. A
   * share that is here stays as it is. One that only the backup has comes back
   * held, since nobody here knows who was let go of it after that, and one that
   * was over does not come back at all.
   */
  setAside(): { readonly putBack: (backup: ReadonlySet<string>) => void } {
    for (const table of SHARED_NAMES) {
      this.#db.exec(`CREATE TEMP TABLE kept_${table} AS SELECT * FROM main.${table}`);
    }
    for (const table of SHARED_NAMES.toReversed()) this.#db.exec(`DELETE FROM main.${table}`);
    return {
      putBack: (backup) => {
        for (const table of SHARED_NAMES) this.#putBack("kept_", table);
        if ([...SHARED_NAMES, "shared_over"].every((table) => backup.has(table))) {
          this.#db.exec("INSERT OR IGNORE INTO main.shared_over SELECT * FROM backup.shared_over");
          this.#db.exec(
            `CREATE TEMP TABLE shares_back AS SELECT share_id FROM backup.shared_books
             WHERE share_id NOT IN (SELECT share_id FROM main.shared_books)
               AND share_id NOT IN (SELECT share_id FROM main.shared_over)`,
          );
          const isBack = "share_id IN (SELECT share_id FROM shares_back)";
          for (const table of SHARE_NAMES) this.#putBack("backup.", table, isBack);
          this.#db.exec(
            `UPDATE main.shared_books SET held = 1 WHERE over_at IS NULL AND ${isBack}`,
          );
          this.#db.exec("DROP TABLE shares_back");
          this.#putBack("backup.", "shared_statements");
        }
        for (const table of SHARED_NAMES) this.#db.exec(`DROP TABLE kept_${table}`);
        // Where the account of the owner did not come back, nobody could go on with it.
        const left = this.#db
          .query<{ share_id: string }, []>(
            "SELECT share_id FROM shared_books WHERE owner_id IS NULL AND over_at IS NULL",
          )
          .all();
        for (const { share_id: share } of left) this.stop(share);
      },
    };
  }

  /** What is of an account that is not here any more goes as with a deletion. */
  #putBack(from: "kept_" | "backup.", table: (typeof SHARED_NAMES)[number], where = "true"): void {
    const isHere = "IN (SELECT account_id FROM main.accounts)";
    const names = this.#db
      .query<{ name: string }, []>(`SELECT name FROM pragma_table_info('${table}')`)
      .all()
      .map(({ name }) => name);
    const goesWithIt = names.includes("account_id") && table !== "shared_people";
    const values = names.map((name) =>
      name === "owner_id" || (name === "account_id" && !goesWithIt)
        ? `iif(${name} ${isHere}, ${name}, NULL)`
        : name,
    );
    this.#db.exec(
      `INSERT OR IGNORE INTO main.${table} (${names.join(", ")})
       SELECT ${values.join(", ")} FROM ${from}${table}
       WHERE ${where}${goesWithIt ? ` AND account_id ${isHere}` : ""}${
         table === "shared_answers"
           ? " AND invitation IN (SELECT invitation FROM main.shared_invitations)"
           : ""
       }`,
    );
  }
}

/** How much one entry takes, as it stands beside the files. */
export const sharedLengthOf = ({ signature, text }: ConnectSharedSigned): number =>
  Buffer.byteLength(text) + signature.length;

function byShare<A>(
  rows: ReadonlyArray<{ readonly share_id: string; readonly what: A }>,
): ReadonlyMap<string, ReadonlyArray<A>> {
  const found = new Map<string, A[]>();
  for (const { share_id: share, what } of rows) {
    const held = found.get(share);
    if (held === undefined) found.set(share, [what]);
    else held.push(what);
  }
  return found;
}
