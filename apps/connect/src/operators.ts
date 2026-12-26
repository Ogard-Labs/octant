import type { Database } from "bun:sqlite";
import { sha256Hex } from "./keys.ts";
import type { Clock } from "./limits.ts";
import type { NewPasskey, PasskeyAlgorithm } from "./webauthn.ts";

const CODE_LIFETIME_MS = 10 * 60 * 1000;
const PASSKEYS_MOST = 10;
const LOG_MOST = 1_000;
const LOG_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;

export const OPERATOR_TABLES = `
  CREATE TABLE IF NOT EXISTS operator_passkeys (
    credential_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, public_key TEXT NOT NULL,
    algorithm INTEGER NOT NULL, backup_eligible INTEGER NOT NULL,
    added_at INTEGER NOT NULL, last_used_at INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS operator_codes (
    digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS operator_log (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, by TEXT NOT NULL,
    what TEXT NOT NULL, about TEXT NOT NULL
  ) STRICT;
`;

export interface OperatorPasskey extends NewPasskey {
  /** What whoever added it called it, and what the log calls who did something. */
  readonly name: string;
  readonly addedAt: number;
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
 * Who may open the panel, and what they did there. An operator is a passkey
 * and nothing else: they have no account here by it, and an account makes
 * nobody an operator. None of it is in a restored backup's place.
 */
export class Operators {
  readonly #db: Database;
  readonly #clock: Clock;

  constructor(db: Database, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  /** Keeps a code that adds one passkey, in place of any earlier one. */
  setCode(code: string): void {
    this.#db.transaction(() => {
      this.#db.query("DELETE FROM operator_codes").run();
      this.#db
        .query("INSERT INTO operator_codes (digest, expires_at) VALUES (?, ?)")
        .run(sha256Hex(code), this.#clock() + CODE_LIFETIME_MS);
    })();
  }

  codeStands(code: string): boolean {
    return (
      this.#db
        .query("SELECT 1 FROM operator_codes WHERE digest = ? AND expires_at > ?")
        .get(sha256Hex(code), this.#clock()) !== null
    );
  }

  /** Why no passkey of that name can be added, whatever the code. */
  refuses(name: string): "name-taken" | "passkeys-full" | undefined {
    const held = this.passkeys();
    if (held.some((passkey) => passkey.name === name)) return "name-taken";
    return held.length >= PASSKEYS_MOST ? "passkeys-full" : undefined;
  }

  /** Adds the passkey and spends the code, or does neither. */
  addPasskey(code: string, passkey: NewPasskey & { readonly name: string }): boolean {
    return this.#db.transaction(() => {
      if (!this.codeStands(code) || this.refuses(passkey.name) !== undefined) return false;
      const added = this.#db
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
        ).changes;
      if (added === 0) return false;
      this.#db.query("DELETE FROM operator_codes").run();
      return true;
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

  removePasskeys(): number {
    this.#db.query("DELETE FROM operator_codes").run();
    return this.#db.query("DELETE FROM operator_passkeys").run().changes;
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

  /** The newest first. */
  logged(most: number): ReadonlyArray<LoggedAct> {
    return this.#db
      .query<LoggedAct, [number]>(
        "SELECT at, by, what, about FROM operator_log ORDER BY id DESC LIMIT ?",
      )
      .all(most);
  }
}
