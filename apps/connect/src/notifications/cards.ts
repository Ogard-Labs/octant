import { Database } from "bun:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { HubDirectPushEnvironment } from "@octant/contracts";
import type { LiveActivityChannel } from "@octant/push-sender";
import { sha256Hex } from "../keys.ts";

const TABLE = `
  CREATE TABLE IF NOT EXISTS cards (
    card TEXT PRIMARY KEY, channel TEXT NOT NULL,
    environment TEXT NOT NULL, bundle_id TEXT NOT NULL,
    delete_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS cards_by_delete_at ON cards(delete_at);
`;

interface Row {
  readonly card: string;
  readonly channel: string;
  readonly environment: string;
  readonly bundle_id: string;
}

export interface DueCard {
  readonly key: string;
  readonly channel: LiveActivityChannel;
}

function channelOf(row: Row): LiveActivityChannel {
  const environment: HubDirectPushEnvironment =
    row.environment === "development" ? "development" : "production";
  return { id: row.channel, environment, bundleId: row.bundle_id };
}

/**
 * The cards this service started, which is all it keeps: the Apple channel
 * each follows and when to delete it. It is on disk because Apple allows an
 * app a fixed number of channels, and one that a restart forgot would never be
 * given back. A card is kept under the hash of its id, so what is on the disk
 * updates no card, and no phone, computer or token is written down.
 */
export class Cards {
  readonly #db: Database;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const path = join(dataDir, "notifications.sqlite");
    this.#db = new Database(path, { create: true, strict: true });
    chmodSync(path, 0o600);
    this.#db.exec("PRAGMA journal_mode = WAL");
    this.#db.exec(TABLE);
  }

  count(): number {
    const row = this.#db.query<{ n: number }, []>("SELECT count(*) AS n FROM cards").get();
    return row?.n ?? 0;
  }

  add(card: string, channel: LiveActivityChannel, deleteAt: number): void {
    this.#db
      .query(
        "INSERT INTO cards (card, channel, environment, bundle_id, delete_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(sha256Hex(card), channel.id, channel.environment, channel.bundleId, deleteAt);
  }

  find(card: string): LiveActivityChannel | undefined {
    const row = this.#db
      .query<Row, [string]>("SELECT * FROM cards WHERE card = ?")
      .get(sha256Hex(card));
    return row === null ? undefined : channelOf(row);
  }

  /** Has the channel deleted on the next sweep, whatever time it had left. */
  letGo(card: string): void {
    this.#db.query("UPDATE cards SET delete_at = 0 WHERE card = ?").run(sha256Hex(card));
  }

  due(now: number, most: number): ReadonlyArray<DueCard> {
    return this.#db
      .query<Row, [number, number]>(
        "SELECT * FROM cards WHERE delete_at <= ? ORDER BY delete_at LIMIT ?",
      )
      .all(now, most)
      .map((row) => ({ key: row.card, channel: channelOf(row) }));
  }

  postpone(key: string, deleteAt: number): void {
    this.#db.query("UPDATE cards SET delete_at = ? WHERE card = ?").run(deleteAt, key);
  }

  forget(key: string): void {
    this.#db.query("DELETE FROM cards WHERE card = ?").run(key);
  }

  close(): void {
    this.#db.close();
  }
}
