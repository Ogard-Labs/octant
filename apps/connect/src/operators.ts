import type { Database } from "bun:sqlite";
import type { Clock } from "./limits.ts";
import type { NewPasskey, PasskeyAlgorithm } from "./webauthn.ts";

const PASSKEYS_MOST = 10;
const LOG_MOST = 1_000;
const LOG_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
/** What the log calls an address that was forgotten. */
export const FORGOTTEN = "a deleted address";

export const OPERATOR_TABLES = `
  CREATE TABLE IF NOT EXISTS operator_passkeys (
    credential_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, public_key TEXT NOT NULL,
    algorithm INTEGER NOT NULL, backup_eligible INTEGER NOT NULL,
    added_at INTEGER NOT NULL, last_used_at INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS operator_authenticator (
    id INTEGER PRIMARY KEY CHECK (id = 1), secret TEXT NOT NULL,
    added_at INTEGER NOT NULL, last_step INTEGER NOT NULL, last_used_at INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS operator_log (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, by TEXT NOT NULL,
    what TEXT NOT NULL, about TEXT NOT NULL
  ) STRICT;
  DROP TABLE IF EXISTS operator_codes;
`;

export interface OperatorPasskey extends NewPasskey {
  /** What whoever added it called it, and what the log calls who did something. */
  readonly name: string;
  readonly addedAt: number;
  readonly lastUsedAt: number | undefined;
}

/** The one authenticator app, which goes with a code that was sent and never alone. */
export interface OperatorAuthenticator {
  readonly secret: string;
  readonly addedAt: number;
  /** The thirty seconds its last code was for. An earlier one, or the same, works no more. */
  readonly lastStep: number;
  readonly lastUsedAt: number | undefined;
}

export interface LoggedAct {
  readonly at: number;
  readonly by: string;
  readonly what: string;
  /** The address or the setting it was about; empty when there is none. */
  readonly about: string;
}

interface PasskeyRow {
  readonly credential_id: string;
  readonly name: string;
  readonly public_key: string;
  readonly algorithm: number;
  readonly backup_eligible: number;
  readonly added_at: number;
  readonly last_used_at: number | null;
}

const passkeyOf = (row: PasskeyRow): OperatorPasskey => ({
  credentialId: row.credential_id,
  name: row.name,
  publicKey: row.public_key,
  algorithm: row.algorithm as PasskeyAlgorithm,
  backupEligible: row.backup_eligible === 1,
  addedAt: row.added_at,
  lastUsedAt: row.last_used_at ?? undefined,
});

/**
 * What opens the panel beside a code sent to its operator, and what was done
 * there. None of it is an account's, and an account opens nothing there. A
 * restored backup changes none of it.
 */
export class Operators {
  readonly #db: Database;
  readonly #clock: Clock;

  constructor(db: Database, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  /** Why no passkey of that name can be added. */
  refuses(name: string): "name-taken" | "passkeys-full" | undefined {
    const held = this.passkeys();
    if (held.some((passkey) => passkey.name === name)) return "name-taken";
    return held.length >= PASSKEYS_MOST ? "passkeys-full" : undefined;
  }

  addPasskey(passkey: NewPasskey & { readonly name: string }): boolean {
    return this.#db.transaction(() => {
      if (this.refuses(passkey.name) !== undefined) return false;
      const { changes } = this.#db
        .query(
          `INSERT OR IGNORE INTO operator_passkeys
             (credential_id, name, public_key, algorithm, backup_eligible, added_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          passkey.credentialId,
          passkey.name,
          passkey.publicKey,
          passkey.algorithm,
          passkey.backupEligible ? 1 : 0,
          this.#clock(),
        );
      return changes > 0;
    })();
  }

  passkeys(): ReadonlyArray<OperatorPasskey> {
    return this.#db
      .query<PasskeyRow, []>("SELECT * FROM operator_passkeys ORDER BY added_at, name")
      .all()
      .map(passkeyOf);
  }

  passkey(credentialId: string): OperatorPasskey | undefined {
    const row = this.#db
      .query<PasskeyRow, [string]>("SELECT * FROM operator_passkeys WHERE credential_id = ?")
      .get(credentialId);
    return row === null ? undefined : passkeyOf(row);
  }

  usedPasskey(credentialId: string): void {
    this.#db
      .query("UPDATE operator_passkeys SET last_used_at = ? WHERE credential_id = ?")
      .run(this.#clock(), credentialId);
  }

  removePasskey(name: string): boolean {
    return this.#db.query("DELETE FROM operator_passkeys WHERE name = ?").run(name).changes > 0;
  }

  authenticator(): OperatorAuthenticator | undefined {
    const row = this.#db
      .query<
        { secret: string; added_at: number; last_step: number; last_used_at: number | null },
        []
      >("SELECT secret, added_at, last_step, last_used_at FROM operator_authenticator")
      .get();
    return row === null
      ? undefined
      : {
          secret: row.secret,
          addedAt: row.added_at,
          lastStep: row.last_step,
          lastUsedAt: row.last_used_at ?? undefined,
        };
  }

  /** Keeps it when there is none. The code that showed it works is spent with it. */
  addAuthenticator(secret: string, step: number): boolean {
    return (
      this.#db
        .query(
          `INSERT OR IGNORE INTO operator_authenticator (id, secret, added_at, last_step)
           VALUES (1, ?, ?, ?)`,
        )
        .run(secret, this.#clock(), step).changes > 0
    );
  }

  /** Spends the code for those thirty seconds; false when it was spent already. */
  usedAuthenticator(step: number): boolean {
    return (
      this.#db
        .query(
          "UPDATE operator_authenticator SET last_step = ?, last_used_at = ? WHERE last_step < ?",
        )
        .run(step, this.#clock(), step).changes > 0
    );
  }

  removeAuthenticator(): boolean {
    return this.#db.query("DELETE FROM operator_authenticator").run().changes > 0;
  }

  /** Takes everything off that was added, and ends whatever is open. */
  reset(): { readonly passkeys: number; readonly authenticator: boolean } {
    return this.#db.transaction(() => {
      const passkeys = this.#db.query("DELETE FROM operator_passkeys").run().changes;
      const authenticator = this.removeAuthenticator();
      this.#db
        .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('panel-resets', ?)")
        .run(String(this.resets() + 1));
      return { passkeys, authenticator };
    })();
  }

  /** How often that was done, so the running service sees that it was. */
  resets(): number {
    const row = this.#db
      .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'panel-resets'")
      .get();
    return Number(row?.value ?? 0);
  }

  log(act: Omit<LoggedAct, "at">): void {
    const now = this.#clock();
    this.#db
      .query("INSERT INTO operator_log (at, by, what, about) VALUES (?, ?, ?, ?)")
      .run(now, act.by, act.what, act.about);
    this.#db
      .query(
        `DELETE FROM operator_log WHERE at <= ?
           OR id <= (SELECT max(id) FROM operator_log) - ${String(LOG_MOST)}`,
      )
      .run(now - LOG_LIFETIME_MS);
  }

  /** What was done stays, without whom it was about. */
  forget(email: string): boolean {
    return (
      this.#db
        .query(
          `UPDATE operator_log SET about = ?2 || substr(about, length(?1) + 1)
           WHERE about = ?1 OR substr(about, 1, length(?1) + 2) = ?1 || ': '`,
        )
        .run(email, FORGOTTEN).changes > 0
    );
  }

  /** What was done about one address, the oldest first. */
  loggedAbout(email: string): ReadonlyArray<LoggedAct> {
    return this.#db
      .query<LoggedAct, [string]>(
        `SELECT at, by, what, about FROM operator_log
         WHERE about = ?1 OR substr(about, 1, length(?1) + 2) = ?1 || ': ' ORDER BY id`,
      )
      .all(email);
  }

  /** The newest first. */
  logged(most: number): ReadonlyArray<LoggedAct> {
    return this.#db
      .query<LoggedAct, [number]>(
        "SELECT at, by, what, about FROM operator_log ORDER BY id DESC LIMIT ?",
      )
      .all(most);
  }
}
