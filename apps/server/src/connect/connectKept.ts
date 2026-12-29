// Small things that this computer keeps beside what it has at Octant Connect,
// each by a name of its own, and keys that only its vault opens.

import { createHash } from "node:crypto";
import { connectEmailKey } from "@octant/domain/octant-connect-policy";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { LibraryVault } from "./library/connectLibraryVault";

/** Whose it is: an account on an Octant Connect. */
export interface ConnectKeptAccount {
  readonly address: string;
  readonly email: string;
}

/** What the files of an account are called here, which does not say whose they are. */
export const connectKeptName = ({ address, email }: ConnectKeptAccount): string =>
  createHash("sha256")
    .update(`${address}|${connectEmailKey(email)}`)
    .digest("hex")
    .slice(0, 32);

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS kept (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, locked BLOB NOT NULL) STRICT;
`;

export class ConnectKept {
  readonly #database: SqliteConnection;

  constructor(database: SqliteConnection) {
    this.#database = database;
    database.exec(SCHEMA);
  }

  read<A>(name: string): A | undefined {
    const found = this.#database.prepare("SELECT value FROM kept WHERE name = ?").get(name) as
      | { readonly value: string }
      | undefined;
    return found === undefined ? undefined : (JSON.parse(found.value) as A);
  }

  write(name: string, value: unknown): void {
    if (value === undefined) {
      this.#database.prepare("DELETE FROM kept WHERE name = ?").run(name);
      return;
    }
    this.#database
      .prepare("INSERT INTO kept VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value")
      .run(name, JSON.stringify(value));
  }

  // Keys. They are read only with the vault that locked them.

  addSecret(vault: LibraryVault, name: string, secret: Uint8Array): void {
    this.#database
      .prepare("INSERT INTO secrets VALUES (?, ?) ON CONFLICT DO NOTHING")
      .run(name, vault.lock(name, secret));
  }

  /** In place of what it was before. */
  setSecret(vault: LibraryVault, name: string, secret: Uint8Array): void {
    this.#database
      .prepare(
        "INSERT INTO secrets VALUES (?, ?) ON CONFLICT DO UPDATE SET locked = excluded.locked",
      )
      .run(name, vault.lock(name, secret));
  }

  /** Nothing when there is none of that name, or another vault locked it. */
  secret(vault: LibraryVault, name: string): Buffer | undefined {
    const found = this.#database.prepare("SELECT locked FROM secrets WHERE name = ?").get(name) as
      | { readonly locked: Uint8Array }
      | undefined;
    if (found === undefined) return undefined;
    try {
      return vault.open(name, found.locked);
    } catch {
      return undefined;
    }
  }

  forgetSecret(name: string): void {
    this.#database.prepare("DELETE FROM secrets WHERE name = ?").run(name);
  }

  /** By name without `prefix`. One that does not open was locked by another vault, and is left out. */
  secrets(vault: LibraryVault, prefix: string): ReadonlyMap<string, Buffer> {
    const found = new Map<string, Buffer>();
    const rows = this.#database
      .prepare("SELECT name, locked FROM secrets WHERE substr(name, 1, ?) = ?")
      .all(prefix.length, prefix) as ReadonlyArray<{
      readonly name: string;
      readonly locked: Uint8Array;
    }>;
    for (const { locked, name } of rows) {
      try {
        found.set(name.slice(prefix.length), vault.open(name, locked));
      } catch {
        continue;
      }
    }
    return found;
  }

  /** Those whose names begin so, which is all of them where nothing is said. */
  forgetSecrets(prefix = ""): void {
    this.#database
      .prepare("DELETE FROM secrets WHERE substr(name, 1, ?) = ?")
      .run(prefix.length, prefix);
  }
}
