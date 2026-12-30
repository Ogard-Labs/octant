import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  CONNECT_PASSKEYS_MAX,
  type ConnectListedComputer,
  type ConnectPlatform,
  type ConnectRegistration,
  type ConnectRole,
  type ConnectSignInMethod,
  type ConnectThreadSettingsCopy,
} from "@octant/contracts/octant-connect";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import type { UserProfile } from "@octant/contracts/user-profile";
import {
  compareConnectCircles,
  type ConnectCircle,
  connectCircleEntryText,
  connectCircleIsLive,
  connectStoredMembers,
} from "@octant/domain/octant-connect-circle";
import { connectEntryIsIdle } from "@octant/domain/octant-connect-policy";
import { Admissions, ADMISSION_TABLES } from "./admissions.ts";
import { ALLOWANCE_TABLES, Allowances, dayOf, STANDARD_PLAN } from "./allowances.ts";
import { DEPARTURE_TABLES, Departures } from "./departures.ts";
import { keyFingerprint, sha256Hex } from "./keys.ts";
import { LibraryDisk } from "./libraryDisk.ts";
import { LIBRARY_ACCOUNTS, LIBRARY_TABLES, LibraryRecords } from "./libraryRecords.ts";
import type { Clock } from "./limits.ts";
import { LockedFiles } from "./lockedFiles.ts";
import { Operators, OPERATOR_TABLES } from "./operators.ts";
import { SHARED_ACCOUNTS, SHARED_TABLES, SharedRecords } from "./sharedRecords.ts";
import { Terms, TERMS_TABLES } from "./terms.ts";
import type { NewPasskey, PasskeyAlgorithm } from "./webauthn.ts";

const SCHEMA_VERSION = 1;
const SERVER_CODE_LIFETIME_MS = 10 * 60 * 1000;
/** Far more than one person has; it only keeps a taken-over mailbox from filling the disk. */
const ENTRIES_PER_ACCOUNT = 100;
const LAST_USED_STEP_MS = 60_000;

const TABLES = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS listed_addresses (
    email TEXT PRIMARY KEY, added_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS accounts (
    account_id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS provider_links (
    link_id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    issuer TEXT NOT NULL, subject TEXT NOT NULL, name TEXT NOT NULL, linked_at INTEGER NOT NULL,
    UNIQUE (issuer, subject)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS entries (
    entry_id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    key_fingerprint TEXT NOT NULL UNIQUE, public_key TEXT NOT NULL,
    name TEXT NOT NULL, platform TEXT NOT NULL, role TEXT NOT NULL,
    signed_in_at INTEGER NOT NULL, signed_in_by TEXT NOT NULL,
    provider_link_id TEXT REFERENCES provider_links(link_id) ON DELETE CASCADE,
    last_used_at INTEGER NOT NULL,
    host_id TEXT, identity_fingerprint TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS entries_by_account ON entries(account_id);
  CREATE TABLE IF NOT EXISTS computer_proofs (
    entry_id TEXT PRIMARY KEY REFERENCES entries(entry_id) ON DELETE CASCADE,
    identity_fingerprint TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS profiles (
    account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, profile TEXT, updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS thread_settings (
    account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, settings TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS circles (
    account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    circle_id TEXT NOT NULL, entries TEXT NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS circles_by_id ON circles(circle_id);
  CREATE TABLE IF NOT EXISTS past_circles (
    circle_id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    entries TEXT NOT NULL, closed INTEGER NOT NULL, replaced_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS circle_order (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    circle_id TEXT NOT NULL UNIQUE
  ) STRICT;
  CREATE TABLE IF NOT EXISTS server_codes (
    email TEXT PRIMARY KEY, digest TEXT NOT NULL, expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS passkeys (
    credential_id TEXT PRIMARY KEY, passkey_id TEXT NOT NULL UNIQUE,
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    public_key TEXT NOT NULL, algorithm INTEGER NOT NULL, backup_eligible INTEGER NOT NULL,
    added_on TEXT NOT NULL, added_by TEXT NOT NULL, added_at INTEGER NOT NULL, last_used_at INTEGER
  ) STRICT;
  CREATE INDEX IF NOT EXISTS passkeys_by_account ON passkeys(account_id);
  ${ADMISSION_TABLES}
  ${ALLOWANCE_TABLES}
  ${OPERATOR_TABLES}
  ${LIBRARY_TABLES}
  ${SHARED_TABLES}
  ${TERMS_TABLES}
  ${DEPARTURE_TABLES}
`;

/** What a restore brings back. Keys, passkeys and codes are left out on purpose. */
const RESTORED_TABLES = ["listed_addresses", "accounts", "provider_links", "profiles"] as const;
/** A backup from before one of these has no such table. Without a list, its computers put theirs back. */
const RESTORED_IF_THERE = [
  "circles",
  "past_circles",
  "thread_settings",
  "signed_up",
  "waiting_addresses",
] as const;
const ALL_DATA_TABLES = [
  "passkeys",
  "entries",
  "server_codes",
  "let_in",
  ...RESTORED_IF_THERE,
  ...[...RESTORED_TABLES].reverse(),
] as const;

export interface StoredEntry {
  readonly entryId: string;
  readonly accountId: string;
  readonly email: string;
  readonly publicKey: string;
  readonly keyFingerprint: string;
  readonly name: string;
  readonly platform: ConnectPlatform;
  readonly role: ConnectRole;
  readonly signedInAt: number;
  readonly signedInBy: ConnectSignInMethod;
  readonly lastUsedAt: number;
  /** What the entry says; only `memberKey` was shown to be true. */
  readonly computer: ConnectListedComputer | undefined;
  /** The key it signs the circle with: a device's own, or the identity a computer proved to have. */
  readonly memberKey: string | undefined;
}

export interface StoredProviderLink {
  readonly linkId: string;
  readonly accountId: string;
  readonly email: string;
  readonly name: string;
  readonly linkedAt: number;
}

export interface StoredPasskey extends NewPasskey {
  readonly passkeyId: string;
  readonly accountId: string;
  readonly email: string;
  /** The computer it was added on, as that one was called then, and the key it signs the list with. */
  readonly addedOn: string;
  readonly addedBy: string;
  readonly addedAt: number;
  readonly lastUsedAt: number | undefined;
}

/** A circle this service has, or had until another took its place. */
export interface NamedCircle {
  readonly id: string;
  readonly accountId: string;
  readonly entries: ReadonlyArray<ConnectCircleEntry>;
  /** When another took its place; undefined for the one that stands now. */
  readonly replacedAt: number | undefined;
  /** Everyone was signed out since then, by a computer that was on it. */
  readonly closed: boolean;
}

interface CircleRow {
  readonly circle_id: string;
  readonly account_id: string;
  readonly entries: string;
  readonly closed: number;
  readonly replaced_at: number | null;
}

const NAMED_CIRCLES = `SELECT * FROM (
    SELECT circle_id, account_id, entries, 0 AS closed, NULL AS replaced_at FROM circles
    UNION ALL
    SELECT circle_id, account_id, entries, closed, replaced_at FROM past_circles
  )`;

const CIRCLES_WITHOUT_ORDER = `SELECT account_id, circle_id FROM (${NAMED_CIRCLES})
  WHERE circle_id NOT IN (SELECT circle_id FROM circle_order)
  ORDER BY replaced_at IS NULL, replaced_at`;

function namedCircleOf(row: CircleRow): NamedCircle {
  return {
    id: row.circle_id,
    accountId: row.account_id,
    entries: JSON.parse(row.entries) as ReadonlyArray<ConnectCircleEntry>,
    replacedAt: row.replaced_at ?? undefined,
    closed: row.closed === 1,
  };
}

/** A circle that was checked when it was stored, read again without its signatures. */
export function readStoredCircle({
  entries,
  id,
}: Pick<ConnectCircle, "entries" | "id">): ConnectCircle {
  return {
    id,
    entries,
    digests: entries.map((entry) => sha256Hex(connectCircleEntryText(entry))),
    members: connectStoredMembers(entries, keyFingerprint),
  };
}

interface EntryRow {
  readonly entry_id: string;
  readonly account_id: string;
  readonly email: string;
  readonly public_key: string;
  readonly key_fingerprint: string;
  readonly name: string;
  readonly platform: string;
  readonly role: string;
  readonly signed_in_at: number;
  readonly signed_in_by: string;
  readonly last_used_at: number;
  readonly host_id: string | null;
  readonly identity_fingerprint: string | null;
  readonly proven_identity: string | null;
}

const ENTRY_COLUMNS = `entries.*, accounts.email AS email,
    computer_proofs.identity_fingerprint AS proven_identity
  FROM entries
  LEFT JOIN computer_proofs ON computer_proofs.entry_id = entries.entry_id
  JOIN accounts ON accounts.account_id = entries.account_id
  JOIN listed_addresses ON listed_addresses.email = accounts.email`;

function entryOf(row: EntryRow): StoredEntry {
  return {
    entryId: row.entry_id,
    accountId: row.account_id,
    email: row.email,
    publicKey: row.public_key,
    keyFingerprint: row.key_fingerprint,
    name: row.name,
    platform: row.platform as ConnectPlatform,
    role: row.role as ConnectRole,
    signedInAt: row.signed_in_at,
    signedInBy: row.signed_in_by as ConnectSignInMethod,
    lastUsedAt: row.last_used_at,
    computer:
      row.host_id === null || row.identity_fingerprint === null
        ? undefined
        : {
            hostId: row.host_id as ConnectListedComputer["hostId"],
            identityFingerprint: row.identity_fingerprint,
          },
    memberKey:
      row.role === "device"
        ? row.key_fingerprint
        : row.proven_identity !== null && row.proven_identity === row.identity_fingerprint
          ? row.proven_identity
          : undefined,
  };
}

interface PasskeyRow {
  readonly credential_id: string;
  readonly passkey_id: string;
  readonly account_id: string;
  readonly email: string;
  readonly public_key: string;
  readonly algorithm: number;
  readonly backup_eligible: number;
  readonly added_on: string;
  readonly added_by: string;
  readonly added_at: number;
  readonly last_used_at: number | null;
}

/** Only while the address may sign in, as an entry is. */
const PASSKEY_COLUMNS = `passkeys.*, accounts.email AS email
  FROM passkeys
  JOIN accounts ON accounts.account_id = passkeys.account_id
  JOIN listed_addresses ON listed_addresses.email = accounts.email`;

function passkeyOf(row: PasskeyRow): StoredPasskey {
  return {
    passkeyId: row.passkey_id,
    accountId: row.account_id,
    email: row.email,
    credentialId: row.credential_id,
    publicKey: row.public_key,
    algorithm: row.algorithm as PasskeyAlgorithm,
    backupEligible: row.backup_eligible === 1,
    addedOn: row.added_on,
    addedBy: row.added_by,
    addedAt: row.added_at,
    lastUsedAt: row.last_used_at ?? undefined,
  };
}

export interface ListedPerson {
  readonly email: string;
  readonly addedAt: number;
  /** Whether it put itself on the list. */
  readonly signedUp: boolean;
  /** Absent until it signed in once. */
  readonly accountId: string | undefined;
  /** Its apps and computers that are signed in. */
  readonly apps: number;
  readonly lastUsedAt: number | undefined;
}

export type RestoreOutcome =
  | { readonly status: "restored"; readonly accounts: number }
  | { readonly status: "refused"; readonly reason: string };

/**
 * Everything the service keeps, in one SQLite file the service and its
 * commands open side by side. An entry is read only while its address is on
 * the list and it was used within 90 days, whoever asks for it.
 */
export class ConnectStore {
  readonly #db: Database;
  readonly #clock: Clock;
  readonly admissions: Admissions;
  readonly allowances: Allowances;
  readonly operators: Operators;
  readonly library: LibraryRecords;
  readonly shares: SharedRecords;
  readonly terms: Terms;
  readonly departures: Departures;

  constructor(dataDir: string, clock: Clock = Date.now) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const path = join(dataDir, "connect.sqlite");
    const fresh = !existsSync(path);
    this.#db = new Database(path, { create: true, strict: true });
    if (fresh) chmodSync(path, 0o600);
    this.#clock = clock;
    // First, so that every command after it waits for a process that still closes the data.
    this.#db.exec("PRAGMA busy_timeout = 5000");
    this.#db.exec("PRAGMA journal_mode = WAL");
    this.#db.exec("PRAGMA foreign_keys = ON");
    this.#db.exec("PRAGMA secure_delete = ON");
    const version = this.#db.query<{ user_version: number }, []>("PRAGMA user_version").get();
    if ((version?.user_version ?? 0) > SCHEMA_VERSION) {
      this.#db.close();
      throw new Error("This data was written by a newer Octant Connect. Update the service.");
    }
    this.#db.exec(TABLES);
    this.#db.exec(`PRAGMA user_version = ${String(SCHEMA_VERSION)}`);
    this.admissions = new Admissions(this.#db, clock);
    this.allowances = new Allowances(this.#db, clock);
    this.operators = new Operators(this.#db, clock);
    this.library = new LibraryRecords(this.#db, new LibraryDisk(dataDir), clock);
    this.shares = new SharedRecords(this.#db, new LockedFiles(join(dataDir, "shares")), clock);
    this.terms = new Terms(this.#db, clock);
    this.departures = new Departures(this.#db, clock);
    this.#orderCircles();
  }

  close(): void {
    this.#db.close();
  }

  /** What an account's library and shares take together, which its room is measured by. */
  keptBytes(accountId: string): number {
    return this.library.space(accountId).bytes + this.shares.space(accountId).bytes;
  }

  keptBytesOfAll(): number {
    return this.library.spaceOfAll().bytes + this.shares.spaceOfAll().bytes;
  }

  /** Changes when another process wrote, so the service notices its commands. */
  outsideVersion(): number {
    return (
      this.#db.query<{ data_version: number }, []>("PRAGMA data_version").get()?.data_version ?? 0
    );
  }

  // The list of addresses that may sign in.

  /** Adds the setup's first address, once in the life of this data. */
  seed(email: string | undefined): void {
    if (email === undefined) return;
    this.#db.transaction(() => {
      const seeded = this.#db.query("SELECT 1 FROM meta WHERE key = 'seeded'").get() !== null;
      if (seeded) return;
      this.#db.query("INSERT INTO meta (key, value) VALUES ('seeded', '1')").run();
      this.addAddress(email);
    })();
  }

  addresses(): ReadonlyArray<string> {
    return this.#db
      .query<{ email: string }, []>("SELECT email FROM listed_addresses ORDER BY email")
      .all()
      .map((row) => row.email);
  }

  /** Whoever adds an address by hand has answered it, and lifts a block. */
  addAddress(email: string): boolean {
    return this.#db.transaction(() => {
      if (this.admissions.stopWaiting(email)) this.admissions.letIn(email);
      this.admissions.unblock(email);
      return (
        this.#db
          .query("INSERT OR IGNORE INTO listed_addresses (email, added_at) VALUES (?, ?)")
          .run(email, this.#clock()).changes > 0
      );
    })();
  }

  /** Takes an address off the list and keeps it off, however open sign-up is. */
  blockAddress(email: string): boolean {
    return this.#db.transaction(() => {
      this.removeAddress(email);
      return this.admissions.block(email);
    })();
  }

  /**
   * The addresses with what whoever runs this needs to answer for them, the
   * last used first. With a plan it is those whose account has that one today.
   */
  people(find: string, most: number, planId?: string): ReadonlyArray<ListedPerson> {
    return this.#db
      .query<
        {
          email: string;
          added_at: number;
          signed_up: number;
          account_id: string | null;
          apps: number;
          last_used_at: number | null;
        },
        [string, number, string | null, string, string]
      >(
        `SELECT listed_addresses.email, listed_addresses.added_at,
           signed_up.email IS NOT NULL AS signed_up, accounts.account_id,
           count(entries.entry_id) AS apps, max(entries.last_used_at) AS last_used_at
         FROM listed_addresses
         LEFT JOIN signed_up ON signed_up.email = listed_addresses.email
         LEFT JOIN accounts ON accounts.email = listed_addresses.email
         LEFT JOIN entries ON entries.account_id = accounts.account_id
         LEFT JOIN account_plans ON account_plans.account_id = accounts.account_id
           AND (account_plans.last_day IS NULL OR account_plans.last_day >= ?4)
         WHERE instr(listed_addresses.email, ?1) > 0 AND (?3 IS NULL OR (
           accounts.account_id IS NOT NULL AND coalesce(account_plans.plan_id, ?5) = ?3))
         GROUP BY listed_addresses.email
         ORDER BY last_used_at IS NULL, last_used_at DESC, listed_addresses.email
         LIMIT ?2`,
      )
      .all(find, most, planId ?? null, dayOf(this.#clock()), STANDARD_PLAN)
      .map((row) => ({
        email: row.email,
        addedAt: row.added_at,
        signedUp: row.signed_up === 1,
        accountId: row.account_id ?? undefined,
        apps: row.apps,
        lastUsedAt: row.last_used_at ?? undefined,
      }));
  }

  /** Whose accounts these are, for a page that names them. */
  emailsOf(accountIds: ReadonlyArray<string>): ReadonlyMap<string, string> {
    const one = this.#db.query<{ email: string }, [string]>(
      "SELECT email FROM accounts WHERE account_id = ?",
    );
    return new Map(accountIds.map((id) => [id, one.get(id)?.email ?? ""]));
  }

  /**
   * Takes an address off the list, signs its account out and forgets its
   * passkeys, so adding it again brings no key back.
   */
  removeAddress(email: string): boolean {
    return this.#db.transaction(() => {
      this.signOutAddress(email);
      this.#db
        .query(
          "DELETE FROM passkeys WHERE account_id IN (SELECT account_id FROM accounts WHERE email = ?)",
        )
        .run(email);
      this.#db.query("DELETE FROM server_codes WHERE email = ?").run(email);
      this.#db.query("DELETE FROM signed_up WHERE email = ?").run(email);
      this.#db.query("DELETE FROM let_in WHERE email = ?").run(email);
      return this.#db.query("DELETE FROM listed_addresses WHERE email = ?").run(email).changes > 0;
    })();
  }

  /** When each thing about an address was written down that is there still. */
  addressDates(email: string): {
    readonly listedAt: number | undefined;
    readonly signedUpAt: number | undefined;
    readonly waitsSince: number | undefined;
    readonly blockedAt: number | undefined;
  } {
    const at = (sql: string) =>
      this.#db.query<{ at: number }, [string]>(`${sql} WHERE email = ?`).get(email)?.at;
    return {
      listedAt: at("SELECT added_at AS at FROM listed_addresses"),
      signedUpAt: at("SELECT at FROM signed_up"),
      waitsSince: at("SELECT asked_at AS at FROM waiting_addresses"),
      blockedAt: at("SELECT blocked_at AS at FROM blocked_addresses"),
    };
  }

  isListed(email: string): boolean {
    return this.#db.query("SELECT 1 FROM listed_addresses WHERE email = ?").get(email) !== null;
  }

  // Accounts and provider links.

  hasAccount(email: string): boolean {
    return this.accountId(email) !== undefined;
  }

  /** Undefined until somebody signed in with it. */
  accountId(email: string): string | undefined {
    return this.#db
      .query<{ account_id: string }, [string]>("SELECT account_id FROM accounts WHERE email = ?")
      .get(email)?.account_id;
  }

  accountMadeAt(accountId: string): number | undefined {
    return this.#db
      .query<{ at: number }, [string]>("SELECT created_at AS at FROM accounts WHERE account_id = ?")
      .get(accountId)?.at;
  }

  #accountFor(email: string): string {
    const held = this.accountId(email);
    if (held !== undefined) return held;
    const accountId = randomUUID();
    this.#db
      .query("INSERT INTO accounts (account_id, email, created_at) VALUES (?, ?, ?)")
      .run(accountId, email, this.#clock());
    return accountId;
  }

  /** Deletes an account and all that is kept for it. Its address may sign in again and starts anew. */
  deleteAccount(email: string): boolean {
    return this.#deleteWith(email, () => {});
  }

  /**
   * The same for somebody who asked to be forgotten: the address is nowhere any
   * more, but where it is kept out. The last one listed stays on the list,
   * since a service that nobody may sign in to does not start.
   */
  forget(email: string, first: () => void = () => {}): boolean {
    let isKnown = false;
    const also = () => {
      const isLast = this.isListed(email) && this.addresses().length === 1;
      isKnown = this.isListed(email);
      this.removeAddress(email);
      if (isLast) this.addAddress(email);
      if (this.admissions.stopWaiting(email)) isKnown = true;
      if (this.operators.forget(email)) isKnown = true;
    };
    const hadAccount = this.#deleteWith(email, also, first);
    return hadAccount || isKnown;
  }

  /**
   * Only a random number is left of it, by which its links are ended and no backup brings it back.
   * Where `first` or `also` throws, nothing was done.
   */
  #deleteWith(email: string, also: () => void, first: () => void = () => {}): boolean {
    let stopped: ReadonlyArray<string> = [];
    const accountId = this.#db.transaction(() => {
      first();
      const held = this.accountId(email);
      if (held !== undefined) {
        this.departures.noteDeleted(held);
        // Their books stay without it, so that whoever was in them learns that they are over.
        stopped = this.shares.stopAllOf(held);
        this.#db.query("DELETE FROM accounts WHERE account_id = ?").run(held);
      }
      also();
      return held;
    })();
    // What was deleted is still in what was written since the last time this was done.
    this.#db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    if (accountId === undefined) return false;
    try {
      this.library.disk.removeAccount(accountId);
      for (const share of stopped) this.shares.disk.removeFolderNow(share);
    } catch {
      // Nothing names it any more, so it goes when the disk is looked over.
    }
    return true;
  }

  providerLink(issuer: string, subject: string): StoredProviderLink | undefined {
    const row = this.#db
      .query<
        { link_id: string; account_id: string; email: string; name: string; linked_at: number },
        [string, string]
      >(
        `SELECT provider_links.*, accounts.email AS email FROM provider_links
         JOIN accounts ON accounts.account_id = provider_links.account_id
         WHERE issuer = ? AND subject = ?`,
      )
      .get(issuer, subject);
    return row === null
      ? undefined
      : {
          linkId: row.link_id,
          accountId: row.account_id,
          email: row.email,
          name: row.name,
          linkedAt: row.linked_at,
        };
  }

  providerLinks(accountId: string): ReadonlyArray<{
    readonly linkId: string;
    readonly name: string;
    readonly linkedAt: number;
    readonly issuer: string;
    readonly subject: string;
  }> {
    return this.#db
      .query<
        {
          linkId: string;
          name: string;
          linkedAt: number;
          issuer: string;
          subject: string;
        },
        [string]
      >(
        `SELECT link_id AS linkId, name, linked_at AS linkedAt, issuer, subject
         FROM provider_links WHERE account_id = ? ORDER BY linked_at`,
      )
      .all(accountId);
  }

  /** False when that provider account is linked already, here or to someone else. */
  linkProvider(
    accountId: string,
    link: { readonly issuer: string; readonly subject: string; readonly name: string },
  ): boolean {
    return (
      this.#db
        .query(
          `INSERT OR IGNORE INTO provider_links
             (link_id, account_id, issuer, subject, name, linked_at) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(randomUUID(), accountId, link.issuer, link.subject, link.name, this.#clock()).changes >
      0
    );
  }

  /** Ends the link and, with it, every key that came in through it. */
  unlinkProvider(accountId: string, linkId: string): boolean {
    return (
      this.#db
        .query("DELETE FROM provider_links WHERE account_id = ? AND link_id = ?")
        .run(accountId, linkId).changes > 0
    );
  }

  // Passkeys.

  passkeys(accountId: string): ReadonlyArray<StoredPasskey> {
    return this.#db
      .query<PasskeyRow, [string]>(
        `SELECT ${PASSKEY_COLUMNS} WHERE passkeys.account_id = ? ORDER BY passkeys.added_at`,
      )
      .all(accountId)
      .map(passkeyOf);
  }

  passkeyByCredential(credentialId: string): StoredPasskey | undefined {
    const row = this.#db
      .query<PasskeyRow, [string]>(`SELECT ${PASSKEY_COLUMNS} WHERE passkeys.credential_id = ?`)
      .get(credentialId);
    return row === null ? undefined : passkeyOf(row);
  }

  /** Whether anybody here could sign in with one. */
  anyPasskey(): boolean {
    return this.#db.query("SELECT 1 FROM passkeys").get() !== null;
  }

  /** False when the account holds as many as it may, or the passkey is known already. */
  addPasskey(
    passkey: NewPasskey & Pick<StoredPasskey, "accountId" | "addedBy" | "addedOn">,
  ): boolean {
    return this.#db.transaction(() => {
      if (this.passkeys(passkey.accountId).length >= CONNECT_PASSKEYS_MAX) return false;
      return (
        this.#db
          .query(
            `INSERT OR IGNORE INTO passkeys (credential_id, passkey_id, account_id, public_key,
               algorithm, backup_eligible, added_on, added_by, added_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            passkey.credentialId,
            randomUUID(),
            passkey.accountId,
            passkey.publicKey,
            passkey.algorithm,
            passkey.backupEligible ? 1 : 0,
            passkey.addedOn,
            passkey.addedBy,
            this.#clock(),
          ).changes > 0
      );
    })();
  }

  usedPasskey(credentialId: string): void {
    this.#db
      .query("UPDATE passkeys SET last_used_at = ? WHERE credential_id = ?")
      .run(this.#clock(), credentialId);
  }

  removePasskey(accountId: string, passkeyId: string): boolean {
    return (
      this.#db
        .query("DELETE FROM passkeys WHERE account_id = ? AND passkey_id = ?")
        .run(accountId, passkeyId).changes > 0
    );
  }

  /** Removes what these computers added, and answers how many that were. */
  removePasskeysAddedBy(accountId: string, memberKeys: ReadonlyArray<string>): number {
    return this.#db.transaction(() =>
      memberKeys.reduce(
        (removed, memberKey) =>
          removed +
          this.#db
            .query("DELETE FROM passkeys WHERE account_id = ? AND added_by = ?")
            .run(accountId, memberKey).changes,
        0,
      ),
    )();
  }

  /** Removes every way to sign in that was added since then, and answers how many of each. */
  removeWaysInSince(
    accountId: string,
    since: number,
  ): { readonly passkeys: number; readonly providers: number } {
    const remove = (sql: string) => this.#db.query(sql).run(accountId, since).changes;
    return this.#db.transaction(() => ({
      passkeys: remove("DELETE FROM passkeys WHERE account_id = ? AND added_at >= ?"),
      providers: remove("DELETE FROM provider_links WHERE account_id = ? AND linked_at >= ?"),
    }))();
  }

  // Keys.

  /**
   * Signs a key in, making the account the first time. Undefined when the
   * address left the list meanwhile or the account holds too many keys.
   */
  signIn(input: {
    readonly email: string;
    readonly registration: ConnectRegistration;
    readonly by: ConnectSignInMethod;
    /** The provider account it came in through, linked here the first time. */
    readonly provider?: {
      readonly issuer: string;
      readonly subject: string;
      readonly name: string;
    };
    /** The day of the terms that the person was told signing in accepts. */
    readonly accepts?: string | undefined;
  }): StoredEntry | undefined {
    return this.#db.transaction(() => {
      if (!this.isListed(input.email)) return undefined;
      const now = this.#clock();
      // Checked again here: the account may have been made while the person was at the provider,
      // and a provider is never tied to an existing account by its email address.
      if (
        input.provider !== undefined &&
        this.providerLink(input.provider.issuer, input.provider.subject) === undefined &&
        this.hasAccount(input.email)
      ) {
        return undefined;
      }
      const linked =
        input.provider === undefined
          ? undefined
          : this.providerLink(input.provider.issuer, input.provider.subject);
      if (linked !== undefined && linked.email !== input.email) return undefined;
      const fingerprint = keyFingerprint(input.registration.publicKey);
      const held = this.accountId(input.email);
      const others = (held === undefined ? [] : this.entries(held)).filter(
        (entry) => entry.keyFingerprint !== fingerprint,
      );
      if (others.length >= ENTRIES_PER_ACCOUNT) return undefined;
      // Refusals are behind it: from here on everything is written.
      const accountId = this.#accountFor(input.email);
      let linkId: string | null = null;
      if (input.provider !== undefined) {
        this.linkProvider(accountId, input.provider);
        linkId = this.providerLink(input.provider.issuer, input.provider.subject)?.linkId ?? null;
      }
      this.forgetIdle();
      this.#db.query("DELETE FROM entries WHERE key_fingerprint = ?").run(fingerprint);
      const entryId = randomUUID();
      this.#db
        .query(
          `INSERT INTO entries (entry_id, account_id, key_fingerprint, public_key, name, platform,
             role, signed_in_at, signed_in_by, provider_link_id, last_used_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          entryId,
          accountId,
          fingerprint,
          input.registration.publicKey,
          input.registration.name,
          input.registration.platform,
          input.registration.role,
          now,
          input.by,
          linkId,
          now,
        );
      this.departures.used(accountId);
      if (input.accepts !== undefined) this.terms.accept(accountId, input.accepts, "sign-in");
      return this.entryByKey(fingerprint);
    })();
  }

  /** The key's entry, only while its address is listed and it was used within 90 days. */
  entryByKey(fingerprint: string): StoredEntry | undefined {
    return this.#live(
      this.#db
        .query<EntryRow, [string]>(`SELECT ${ENTRY_COLUMNS} WHERE entries.key_fingerprint = ?`)
        .get(fingerprint),
    );
  }

  entry(entryId: string): StoredEntry | undefined {
    return this.#live(
      this.#db
        .query<EntryRow, [string]>(`SELECT ${ENTRY_COLUMNS} WHERE entries.entry_id = ?`)
        .get(entryId),
    );
  }

  #live(row: EntryRow | null): StoredEntry | undefined {
    if (row === null || connectEntryIsIdle(row.last_used_at, this.#clock())) return undefined;
    return entryOf(row);
  }

  entries(accountId: string): ReadonlyArray<StoredEntry> {
    return this.#db
      .query<EntryRow, [string]>(
        `SELECT ${ENTRY_COLUMNS} WHERE entries.account_id = ? ORDER BY entries.signed_in_at`,
      )
      .all(accountId)
      .flatMap((row) => this.#live(row) ?? []);
  }

  used(entry: StoredEntry): void {
    const now = this.#clock();
    if (now - entry.lastUsedAt < LAST_USED_STEP_MS) return;
    this.#db
      .query("UPDATE entries SET last_used_at = ? WHERE entry_id = ?")
      .run(now, entry.entryId);
    this.departures.used(entry.accountId);
  }

  updateEntry(
    entryId: string,
    update: { readonly name: string; readonly computer: ConnectListedComputer | null },
  ): void {
    this.#db
      .query(
        "UPDATE entries SET name = ?, host_id = ?, identity_fingerprint = ? WHERE entry_id = ?",
      )
      .run(
        update.name,
        update.computer?.hostId ?? null,
        update.computer?.identityFingerprint ?? null,
        entryId,
      );
  }

  /** Lists a computer under the identity it proved. An earlier sign-in of the same one no longer stands for it. */
  proveComputer({ accountId, entryId }: StoredEntry, computer: ConnectListedComputer): void {
    const { hostId, identityFingerprint } = computer;
    this.#db.transaction(() => {
      this.#db
        .query(
          `DELETE FROM computer_proofs WHERE identity_fingerprint = ?
             AND entry_id IN (SELECT entry_id FROM entries WHERE account_id = ?)`,
        )
        .run(identityFingerprint, accountId);
      this.#db
        .query(
          "INSERT OR REPLACE INTO computer_proofs (entry_id, identity_fingerprint) VALUES (?, ?)",
        )
        .run(entryId, identityFingerprint);
      this.#db
        .query("UPDATE entries SET host_id = ?, identity_fingerprint = ? WHERE entry_id = ?")
        .run(hostId, identityFingerprint, entryId);
    })();
  }

  signOut(accountId: string, entryId: string): boolean {
    return (
      this.#db
        .query("DELETE FROM entries WHERE account_id = ? AND entry_id = ?")
        .run(accountId, entryId).changes > 0
    );
  }

  /**
   * Signs everyone out. It ends an earlier list for good only when a computer
   * on that list asked. Asked on a web page, or on a computer somebody else
   * began a list with, it would end the person's own.
   */
  signOutAccount({ accountId, memberKey }: Pick<StoredEntry, "accountId" | "memberKey">): void {
    this.#db.transaction(() => {
      const earlier = this.#db
        .query<CircleRow, [string]>(
          `${NAMED_CIRCLES} WHERE account_id = ? AND replaced_at IS NOT NULL`,
        )
        .all(accountId)
        .map(namedCircleOf);
      for (const { entries, id } of earlier) {
        const asker = connectStoredMembers(entries, keyFingerprint).get(memberKey ?? "");
        if (asker?.role !== "computer") continue;
        this.#db.query("UPDATE past_circles SET closed = 1 WHERE circle_id = ?").run(id);
      }
      this.#db.query("DELETE FROM entries WHERE account_id = ?").run(accountId);
    })();
  }

  signOutAddress(email: string): number {
    return this.#db
      .query(
        "DELETE FROM entries WHERE account_id IN (SELECT account_id FROM accounts WHERE email = ?)",
      )
      .run(email).changes;
  }

  signOutEveryone(): number {
    return this.#db.query("DELETE FROM entries").run().changes;
  }

  forgetIdle(): void {
    const now = this.#clock();
    const idle = this.#db
      .query<{ entry_id: string; last_used_at: number }, []>(
        "SELECT entry_id, last_used_at FROM entries",
      )
      .all()
      .filter((row) => connectEntryIsIdle(row.last_used_at, now));
    for (const row of idle) {
      this.#db.query("DELETE FROM entries WHERE entry_id = ?").run(row.entry_id);
    }
    this.#db.query("DELETE FROM server_codes WHERE expires_at <= ?").run(now);
  }

  // Codes printed on the server.

  /** Keeps a new code for a listed address in place of any earlier one. */
  setServerCode(email: string, code: string): boolean {
    if (!this.isListed(email)) return false;
    this.#db
      .query("INSERT OR REPLACE INTO server_codes (email, digest, expires_at) VALUES (?, ?, ?)")
      .run(email, sha256Hex(code), this.#clock() + SERVER_CODE_LIFETIME_MS);
    return true;
  }

  /** Uses the code up. Eighty random bits, so a wrong guess costs its owner nothing. */
  takeServerCode(email: string, code: string): boolean {
    return (
      this.#db
        .query("DELETE FROM server_codes WHERE email = ? AND digest = ? AND expires_at > ?")
        .run(email, sha256Hex(code), this.#clock()).changes > 0
    );
  }

  // The profile.

  profile(accountId: string): {
    readonly revision: number;
    readonly profile: unknown;
    readonly updatedAt: number | undefined;
  } {
    const row = this.#db
      .query<{ revision: number; profile: string | null; updated_at: number }, [string]>(
        "SELECT revision, profile, updated_at FROM profiles WHERE account_id = ?",
      )
      .get(accountId);
    return {
      revision: row?.revision ?? 0,
      profile: row === null || row.profile === null ? undefined : JSON.parse(row.profile),
      updatedAt: row?.updated_at,
    };
  }

  /** Writes over exactly the copy the edit was made against; false when there is a newer one. */
  writeProfile(accountId: string, baseRevision: number, profile: UserProfile | undefined): boolean {
    return this.#db.transaction(() => {
      if (this.profile(accountId).revision !== baseRevision) return false;
      // The revision outlives a deleted copy, so a computer can tell "deleted" from "never had one".
      this.#db
        .query(
          `INSERT OR REPLACE INTO profiles (account_id, revision, profile, updated_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(
          accountId,
          baseRevision + 1,
          profile === undefined ? null : JSON.stringify(profile),
          this.#clock(),
        );
      return true;
    })();
  }

  /** Keep the raw copy available for a revision check even if this build cannot read it. */
  threadSettings(accountId: string): {
    readonly revision: number;
    readonly settings: string | null;
  } {
    const row = this.#db
      .query<{ revision: number; settings: string | null }, [string]>(
        "SELECT revision, settings FROM thread_settings WHERE account_id = ?",
      )
      .get(accountId);
    return row ?? { revision: 0, settings: null };
  }

  /** Keep a deletion's revision so an offline edit cannot bring the copy back. */
  writeThreadSettings(
    accountId: string,
    baseRevision: number,
    settings: ConnectThreadSettingsCopy | undefined,
  ): boolean {
    return this.#db.transaction(() => {
      if (this.threadSettings(accountId).revision !== baseRevision) return false;
      this.#db
        .query(
          "INSERT OR REPLACE INTO thread_settings (account_id, revision, settings) VALUES (?, ?, ?)",
        )
        .run(accountId, baseRevision + 1, settings === undefined ? null : JSON.stringify(settings));
      return true;
    })();
  }

  // The circle, as the person's computers signed it.

  circle(accountId: string): ReadonlyArray<ConnectCircleEntry> {
    return this.storedCircle(accountId)?.entries ?? [];
  }

  /** The circle and when it was last written; undefined when there never was one. */
  storedCircle(
    accountId: string,
  ):
    | { readonly entries: ReadonlyArray<ConnectCircleEntry>; readonly updatedAt: number }
    | undefined {
    const row = this.#db
      .query<{ entries: string; updated_at: number }, [string]>(
        "SELECT entries, updated_at FROM circles WHERE account_id = ?",
      )
      .get(accountId);
    return row === null
      ? undefined
      : {
          entries: JSON.parse(row.entries) as ReadonlyArray<ConnectCircleEntry>,
          updatedAt: row.updated_at,
        };
  }

  /** A circle by its id, whichever account has it or had it: the last there was of it. */
  circleNamed(circleId: string): NamedCircle | undefined {
    const row = this.#db
      .query<CircleRow, [string]>(`${NAMED_CIRCLES} WHERE circle_id = ?`)
      .get(circleId);
    return row === null ? undefined : namedCircleOf(row);
  }

  /** The one that stands now. */
  standingCircle(accountId: string): NamedCircle | undefined {
    const row = this.#db
      .query<CircleRow, [string]>(`${NAMED_CIRCLES} WHERE account_id = ? AND replaced_at IS NULL`)
      .get(accountId);
    return row === null ? undefined : namedCircleOf(row);
  }

  /** How much text all the lists of an account are, which reading them takes time by. */
  circlesLength(accountId: string): number {
    return (
      this.#db
        .query<{ length: number }, [string]>(
          `SELECT coalesce(sum(length(entries)), 0) AS length FROM (${NAMED_CIRCLES})
           WHERE account_id = ?`,
        )
        .get(accountId)?.length ?? 0
    );
  }

  /** Every circle of an account in the order they last stood, with the one that stands now last. */
  circlesOf(accountId: string): ReadonlyArray<NamedCircle> {
    return this.#db
      .query<CircleRow, [string]>(
        `${NAMED_CIRCLES} WHERE account_id = ? ORDER BY replaced_at IS NULL, replaced_at`,
      )
      .all(accountId)
      .map(namedCircleOf);
  }

  /** Those from before the order was kept, as far as it can still be told. */
  #orderCircles(): void {
    for (const { account_id: accountId, circle_id: id } of this.#db
      .query<Pick<CircleRow, "account_id" | "circle_id">, []>(CIRCLES_WITHOUT_ORDER)
      .all()) {
      this.#db
        .query("INSERT INTO circle_order (account_id, circle_id) VALUES (?, ?)")
        .run(accountId, id);
    }
  }

  /** The names of all of them in the order that they were first written here. */
  circlesBegun(accountId: string): ReadonlyArray<string> {
    return this.#db
      .query<{ circle_id: string }, [string]>(
        "SELECT circle_id FROM circle_order WHERE account_id = ? ORDER BY seq",
      )
      .all(accountId)
      .map((row) => row.circle_id);
  }

  /** Those that were first written here after this one was. Putting it back changes nothing in that. */
  circlesAfter(accountId: string, circleId: string): ReadonlySet<string> {
    const rows = this.#db
      .query<{ circle_id: string }, [string, string]>(
        `SELECT circle_id FROM circle_order WHERE account_id = ?1
           AND seq > (SELECT seq FROM circle_order WHERE circle_id = ?2 AND account_id = ?1)`,
      )
      .all(accountId, circleId);
    return new Set(rows.map((row) => row.circle_id));
  }

  /**
   * Writes in place of the list the caller checked, unless another came first.
   * A circle is one account's alone: a computer that was removed still has the
   * old list and a key that signs, and could go on from it in its own account.
   * The last of a circle that another takes the place of is kept, so a computer
   * that was away learns how it ended and nobody brings an ended one back.
   */
  writeCircle(
    accountId: string,
    held: ReadonlyArray<ConnectCircleEntry>,
    { entries, id }: Pick<ConnectCircle, "entries" | "id">,
  ): "written" | "changed" | "anothers" {
    return this.#db.transaction(() => {
      if (JSON.stringify(this.circle(accountId)) !== JSON.stringify(held)) return "changed";
      if ((this.circleNamed(id)?.accountId ?? accountId) !== accountId) return "anothers";
      this.#db
        .query(
          `INSERT OR REPLACE INTO past_circles (circle_id, account_id, entries, closed, replaced_at)
           SELECT circle_id, account_id, entries, 0, ? FROM circles
           WHERE account_id = ? AND circle_id <> ?`,
        )
        .run(this.#clock(), accountId, id);
      this.#db.query("DELETE FROM past_circles WHERE circle_id = ?").run(id);
      this.#db
        .query(
          `INSERT INTO circles (account_id, circle_id, entries, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (account_id) DO UPDATE SET circle_id = excluded.circle_id,
             entries = excluded.entries, updated_at = excluded.updated_at`,
        )
        .run(accountId, id, JSON.stringify(entries), this.#clock());
      this.#db
        .query("INSERT OR IGNORE INTO circle_order (account_id, circle_id) VALUES (?, ?)")
        .run(accountId, id);
      return "written";
    })();
  }

  // Backups.

  backup(path: string): void {
    if (existsSync(path)) throw new Error("That file exists already.");
    // Readable by nobody else from its first byte.
    const before = process.umask(0o077);
    const part = `${path}.${randomUUID()}.part`;
    try {
      this.#db.query("VACUUM INTO ?").run(part);
      // What an authenticator app shares with this server stays on this server.
      const copy = new Database(part);
      try {
        copy.exec("PRAGMA secure_delete = ON");
        copy.exec("DELETE FROM operator_authenticator");
      } finally {
        copy.close();
      }
      renameSync(part, path);
    } finally {
      rmSync(part, { force: true });
      process.umask(before);
    }
    this.#db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('backed-up-at', ?)")
      .run(String(this.#clock()));
  }

  /** When a backup was last written, wherever it was taken afterwards. */
  backedUpAt(): number | undefined {
    const row = this.#db
      .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'backed-up-at'")
      .get();
    return row === null ? undefined : Number(row.value);
  }

  /**
   * Puts a backup's accounts, links, profiles, circles and address list in place of
   * what is here, and brings no key or passkey back: everyone signs in again,
   * so a device signed out since the backup stays out. What this service has
   * of the circles since then is kept, and sign-up is closed. An account that
   * came since is kept when it has an artifact library or a part in a share,
   * which nobody else may have. Whoever runs this lists its address again to let
   * that person in. One that was deleted stays deleted.
   */
  restore(path: string): RestoreOutcome {
    if (!existsSync(path)) return { status: "refused", reason: "There is no such file." };
    let version: number | undefined;
    let tables: ReadonlySet<string>;
    try {
      const backup = new Database(path, { readonly: true });
      version = backup
        .query<{ user_version: number }, []>("PRAGMA user_version")
        .get()?.user_version;
      tables = new Set(
        backup
          .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all()
          .map((row) => row.name),
      );
      backup.close();
    } catch {
      return { status: "refused", reason: "That file is not an Octant Connect backup." };
    }
    if (version !== SCHEMA_VERSION || !RESTORED_TABLES.every((table) => tables.has(table))) {
      return { status: "refused", reason: "That file is not a backup this version can read." };
    }
    this.#db.query("ATTACH DATABASE ? AS backup").run(path);
    try {
      this.#db.transaction(() => {
        const known = this.#db.query<CircleRow, []>(NAMED_CIRCLES).all().map(namedCircleOf);
        this.#db.exec("CREATE TEMP TABLE kept_order AS SELECT * FROM main.circle_order");
        // With a library or a share, or begun by somebody who had deleted the one that the backup has.
        this.#db.exec(
          `CREATE TEMP TABLE kept_accounts AS SELECT * FROM main.accounts
           WHERE account_id IN (${LIBRARY_ACCOUNTS}) OR account_id IN (${SHARED_ACCOUNTS})
             OR email IN (
               SELECT email FROM backup.accounts JOIN main.deleted_accounts USING (account_id))`,
        );
        this.#db.exec("CREATE TEMP TABLE here AS SELECT email FROM main.accounts");
        this.#db.exec(
          `CREATE TEMP TABLE kept_allowances AS SELECT email, number, most, last_day
           FROM main.allowances JOIN main.accounts USING (account_id)`,
        );
        this.#db.exec(
          `CREATE TEMP TABLE kept_plans AS SELECT email, plan_id, last_day
           FROM main.account_plans JOIN main.accounts USING (account_id)`,
        );
        const library = this.library.setAside();
        const shares = this.shares.setAside();
        const terms = this.terms.setAside();
        const departures = this.departures.setAside();
        for (const table of ALL_DATA_TABLES) this.#db.exec(`DELETE FROM main.${table}`);
        const optional = RESTORED_IF_THERE.filter((table) => tables.has(table));
        for (const table of [...RESTORED_TABLES, ...optional]) {
          this.#db.exec(`INSERT INTO main.${table} SELECT * FROM backup.${table}`);
        }
        // One address has one account: the backup's was deleted since, or this one would not be here.
        this.#db.exec(
          `DELETE FROM main.accounts WHERE EXISTS (SELECT 1 FROM kept_accounts AS kept
             WHERE kept.email = accounts.email AND kept.account_id <> accounts.account_id)`,
        );
        this.#db.exec("INSERT OR IGNORE INTO main.accounts SELECT * FROM kept_accounts");
        this.#db.exec("DROP TABLE kept_accounts");
        departures.keepGone(tables);
        // Whoever had an account here keeps the plan and the numbers it had, also when it had
        // none, and also when it is another account of the same address that comes back.
        this.#db.exec(
          `INSERT INTO main.allowances (account_id, number, most, last_day)
           SELECT account_id, number, most, last_day
           FROM main.accounts JOIN kept_allowances USING (email)`,
        );
        if (tables.has("allowances")) {
          this.#db.exec(
            `INSERT INTO main.allowances (account_id, number, most, last_day)
             SELECT account_id, number, most, last_day
             FROM backup.allowances JOIN main.accounts USING (account_id)
             WHERE email NOT IN (SELECT email FROM here)`,
          );
        }
        this.#db.exec(
          `INSERT INTO main.account_plans (account_id, plan_id, last_day)
           SELECT account_id, plan_id, last_day FROM main.accounts JOIN kept_plans USING (email)`,
        );
        if (tables.has("account_plans") && tables.has("plans")) {
          const back = this.#db
            .query<
              {
                readonly account_id: string;
                readonly planId: string;
                readonly name: string;
                readonly numbers: string;
                readonly lastDay: string | null;
              },
              []
            >(
              `SELECT account_id, plan_id AS planId, name, numbers, last_day AS lastDay
               FROM backup.account_plans JOIN backup.plans USING (plan_id)
                 JOIN main.accounts USING (account_id)
               WHERE email NOT IN (SELECT email FROM here)`,
            )
            .all();
          for (const { account_id: accountId, ...had } of back) {
            this.allowances.bringPlan(accountId, had);
          }
        }
        for (const table of ["kept_allowances", "kept_plans", "here"]) {
          this.#db.exec(`DROP TABLE ${table}`);
        }
        // A block here stands, and one from the backup joins it. Neither is let back in.
        if (tables.has("blocked_addresses")) {
          this.#db.exec(
            "INSERT OR IGNORE INTO main.blocked_addresses SELECT * FROM backup.blocked_addresses",
          );
        }
        for (const { email } of this.admissions.blocked()) {
          this.removeAddress(email);
          this.admissions.stopWaiting(email);
        }
        const orders = tables.has("circle_order")
          ? ["backup.circle_order", "kept_order"]
          : ["kept_order"];
        for (const order of orders) {
          this.#db.exec(
            `INSERT OR IGNORE INTO main.circle_order (account_id, circle_id)
             SELECT account_id, circle_id FROM ${order}
             WHERE account_id IN (SELECT account_id FROM main.accounts) ORDER BY seq`,
          );
        }
        this.#db.exec("DROP TABLE kept_order");
        this.#orderCircles();
        for (const circle of known) this.#keepAfterRestore(circle);
        library.putBack(tables);
        shares.putBack(tables);
        terms.putBack(tables);
        departures.putBack(tables);
        // Whoever puts a backup back looks at it first, and then lets new people in.
        this.admissions.setRules({ mode: "closed" });
        this.#db.exec("INSERT OR IGNORE INTO meta (key, value) VALUES ('seeded', '1')");
      })();
    } finally {
      this.#db.exec("DETACH DATABASE backup");
    }
    const accounts = this.#db
      .query<{ count: number }, []>("SELECT count(*) AS count FROM accounts")
      .get();
    return { status: "restored", accounts: accounts?.count ?? 0 };
  }

  /**
   * A restore takes no circle back to an earlier day: a key taken off since
   * would be good again, and the person's computers would ask about a list they
   * had left. The one that stands here goes on standing, and the backup's does
   * where there was none. Of two copies of one the longer counts.
   */
  #keepAfterRestore(known: NamedCircle): void {
    const { accountId, id, replacedAt } = known;
    const account = this.#db.query("SELECT 1 FROM accounts WHERE account_id = ?").get(accountId);
    const restored = this.circleNamed(id);
    if (account === null || (restored?.accountId ?? accountId) !== accountId) return;
    const goesOn =
      restored !== undefined &&
      compareConnectCircles(readStoredCircle(known), readStoredCircle(restored)) === "newer";
    const { entries } = goesOn ? restored : known;
    if (replacedAt === undefined) {
      this.writeCircle(accountId, this.circle(accountId), { entries, id });
      return;
    }
    this.#db.query("DELETE FROM circles WHERE circle_id = ?").run(id);
    const closed = known.closed || restored?.closed === true;
    this.#db
      .query(
        `INSERT OR REPLACE INTO past_circles (circle_id, account_id, entries, closed, replaced_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, accountId, JSON.stringify(entries), closed ? 1 : 0, replacedAt);
  }
}
