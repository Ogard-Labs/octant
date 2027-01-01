import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Schema } from "effect";
import { CLOUD_DOCUMENT_MAX_BYTES } from "@octant/contracts/cloud-documents";
import { openSqlite, type SqliteConnection } from "../../persistence/sqlitePort";
import { check, guarded, LocalStorageError, requireAccess, type Allowed } from "./localAccess";

const retention = 7 * 24 * 60 * 60 * 1000;
const capacity = 128 * 1024 * 1024;
const fileLimit = CLOUD_DOCUMENT_MAX_BYTES;
const previousLimit = 5;
const id = Schema.String.check(Schema.isGUID());
const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const Entry = Schema.Struct({
  id,
  operationId: id,
  createdAt: Schema.Int,
  expiresAt: Schema.Int,
  size: Schema.Int,
  revision: Schema.NonEmptyString,
  phase: Schema.Literals(["captured", "confirmed", "restored"]),
  actor: Schema.Literals(["person", "agent"]),
  turnId: Schema.optional(Schema.NonEmptyString),
  restoredFrom: Schema.optional(id),
  after: Schema.optional(Schema.NonEmptyString),
});
export type HistoryEntry = typeof Entry.Type;
const StoredEntry = Schema.Struct({
  ...Entry.fields,
  threadId: id,
  target: digest,
  scope: digest,
  contentDigest: digest,
  afterDigest: Schema.optional(digest),
});
type StoredEntry = typeof StoredEntry.Type;
const decode = Schema.decodeUnknownSync(StoredEntry, { onExcessProperty: "error" });

export interface HistoryScope {
  readonly threadId: string;
  /** Stable account and item, independent of any given version or link. */
  readonly target: string;
  /** Includes the host's current authorization generation. */
  readonly grant: string;
  /** A region-only grant binds every snapshot to its anchor. */
  readonly region?: string;
}
interface Capture {
  readonly bytes: Uint8Array;
  readonly revision: string;
  readonly operationId: string;
  readonly actor: "person" | "agent";
  readonly turnId?: string;
  readonly restoredFrom?: string;
}
interface FileHistoryOptions {
  readonly directory: string;
  readonly key: () => Promise<Uint8Array>;
  /** Synchronous journal append in the host, never a network operation. */
  readonly record: (event: {
    readonly threadId: string;
    readonly entryId: string;
    readonly operationId: string;
    readonly phase: HistoryEntry["phase"] | "removed";
  }) => void;
  /** A journal tombstone wins over an older restored private index. */
  readonly isRetired?: (entryId: string) => boolean;
  readonly isSettled?: (operationId: string) => boolean;
  readonly now?: () => number;
  /** May narrow, never widen, the host ceiling. */
  readonly maximumBytes?: number;
}
function hash(value: Uint8Array | string) {
  return createHash("sha256").update(value).digest("hex");
}
function binding(scope: HistoryScope) {
  return hash(JSON.stringify([scope.threadId, scope.target, scope.grant, scope.region ?? null]));
}
function sealed(key: Buffer, name: string, bytes: Uint8Array) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(name));
  return Buffer.concat([nonce, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
}
function opened(key: Buffer, name: string, locked: Uint8Array) {
  check(locked.length >= 28);
  const decipher = createDecipheriv("aes-256-gcm", key, locked.subarray(0, 12), {
    authTagLength: 16,
  });
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(locked.subarray(-16));
  return Buffer.concat([decipher.update(locked.subarray(12, -16)), decipher.final()]);
}

function openRecovery(directory: string) {
  check(isAbsolute(directory));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const folder = lstatSync(directory);
  check(folder.isDirectory() && realpathSync.native(directory) === directory);
  if (process.platform !== "win32")
    check(folder.uid === process.getuid?.() && (folder.mode & 0o077) === 0);
  const path = join(directory, "history.sqlite");
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const info = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (info) check(info.isFile() && info.nlink === 1);
  }
  const db = openSqlite(path);
  try {
    db.exec(`PRAGMA synchronous=FULL;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY, metadata BLOB NOT NULL, contents BLOB NOT NULL
      );`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

interface Session {
  readonly db: SqliteConnection;
  readonly key: Buffer;
  readonly now: number;
  readonly entries: readonly StoredEntry[];
}
function metadata(key: Buffer, entry: StoredEntry) {
  return sealed(key, "entry/" + entry.id, Buffer.from(JSON.stringify(entry)));
}
function readEntries(db: SqliteConnection, key: Buffer): readonly StoredEntry[] {
  const rows = db.prepare("SELECT id,metadata FROM snapshots ORDER BY rowid").all();
  return rows.map((row) => {
    const { id, metadata } = row as { readonly id: string; readonly metadata: Uint8Array };
    const entry = decode(JSON.parse(opened(key, "entry/" + id, metadata).toString("utf8")));
    check(
      entry.id === id &&
        entry.size >= 0 &&
        entry.size <= fileLimit &&
        entry.expiresAt === entry.createdAt + retention,
    );
    return entry;
  });
}
function readSnapshot({ db, key }: Session, entry: StoredEntry) {
  const row = db.prepare("SELECT contents FROM snapshots WHERE id=?").get(entry.id) as
    | { readonly contents: Uint8Array }
    | undefined;
  check(row && row.contents.length === entry.size + 28);
  const bytes = opened(key, "file/" + entry.id, row.contents);
  check(hash(bytes) === entry.contentDigest);
  return bytes;
}
function find(session: Session, scope: HistoryScope, id: string) {
  const entry = session.entries.find((row) => row.id === id && row.scope === binding(scope));
  check(entry && entry.expiresAt > session.now);
  return entry;
}

/** A pending capture and the version selected for restore must survive quota pressure. */
function makeRoom(session: Session, entry: StoredEntry, maximum: number) {
  const pinned = new Set([entry.restoredFrom]);
  for (const row of session.entries) {
    if (row.phase === "captured") {
      check(row.target !== entry.target);
      pinned.add(row.id);
      pinned.add(row.restoredFrom);
    }
    check(row.operationId !== entry.operationId);
  }
  const removed = new Set<StoredEntry>();
  let used = entry.size;
  let versions = 1;
  for (const row of session.entries) {
    used += row.size;
    if (row.target === entry.target) versions++;
  }
  for (const row of session.entries) {
    if (versions <= previousLimit) break;
    if (row.target === entry.target && !pinned.has(row.id)) {
      removed.add(row);
      versions--;
      used -= row.size;
    }
  }
  for (const row of session.entries) {
    if (used <= maximum) break;
    if (!removed.has(row) && !pinned.has(row.id)) {
      removed.add(row);
      used -= row.size;
    }
  }
  if (used > maximum || versions > previousLimit) throw new LocalStorageError("too-large");
  return removed;
}

/**
 * The private index and bytes are one encrypted, host-bound transaction.
 * The journal holds opaque references only. Reading or rebuilding this store
 * never writes to a source file or invokes a provider.
 */
export class FileHistory {
  readonly #options: FileHistoryOptions;
  constructor(options: FileHistoryOptions) {
    this.#options = options;
  }

  #record(entry: StoredEntry, phase: HistoryEntry["phase"] | "removed") {
    this.#options.record({
      threadId: entry.threadId,
      entryId: entry.id,
      operationId: entry.operationId,
      phase,
    });
  }

  #remove(db: SqliteConnection, entry: StoredEntry) {
    check(db.prepare("DELETE FROM snapshots WHERE id=?").run(entry.id).changes === 1);
    this.#record(entry, "removed");
  }

  #transaction<T>(allowed: Allowed, operation: (session: Session) => T): Promise<T> {
    return guarded(async () => {
      requireAccess(allowed);
      const master = await this.#options.key();
      requireAccess(allowed);
      check(master.length === 32);
      const key = Buffer.from(hkdfSync("sha256", master, "", "octant.storage.history.v1", 32));
      try {
        const db = openRecovery(this.#options.directory);
        try {
          const now = this.#options.now?.() ?? Date.now();
          // Expiry and tombstones must commit even when the requested read is
          // of a just-expired entry and consequently refuses.
          const entries = db.transaction(() => {
            const kept: StoredEntry[] = [];
            for (const entry of readEntries(db, key)) {
              if (this.#options.isRetired?.(entry.id)) {
                db.prepare("DELETE FROM snapshots WHERE id=?").run(entry.id);
              } else if (
                entry.expiresAt <= now ||
                (entry.phase === "captured" && this.#options.isSettled?.(entry.operationId))
              ) {
                this.#remove(db, entry);
              } else {
                kept.push(entry);
              }
            }
            return kept;
          })();
          requireAccess(allowed);
          return db.transaction(() => {
            const result = operation({ db, key, now, entries });
            requireAccess(allowed);
            return result;
          })();
        } finally {
          db.close();
        }
      } finally {
        key.fill(0);
      }
    });
  }

  list(scope: HistoryScope, allowed: Allowed): Promise<readonly HistoryEntry[]> {
    const key = binding(scope);
    return this.#transaction(allowed, (session) =>
      session.entries
        .filter((entry) => entry.scope === key)
        .reverse()
        .map(
          ({
            threadId: _thread,
            target: _target,
            scope: _scope,
            contentDigest: _digest,
            afterDigest: _after,
            ...entry
          }) => entry,
        ),
    );
  }

  read(scope: HistoryScope, id: string, allowed: Allowed): Promise<Uint8Array> {
    return this.#transaction(allowed, (session) => {
      const entry = find(session, scope, id);
      check(entry.phase !== "captured");
      return readSnapshot(session, entry);
    });
  }

  /** Must finish before sending anything. A rejected capture blocks the update. */
  capture(scope: HistoryScope, change: Capture, allowed: Allowed): Promise<string> {
    return this.#transaction(allowed, (session) => {
      if (change.bytes.length > fileLimit) throw new LocalStorageError("too-large");
      if (scope.region !== undefined) {
        check(scope.region.length > 0);
        const text = new TextDecoder("utf-8", { fatal: true }).decode(change.bytes);
        if (text.length > 65_536) throw new LocalStorageError("too-large");
      }
      if (change.restoredFrom !== undefined) {
        const source = find(session, scope, change.restoredFrom);
        check(change.actor === "person" && source.phase !== "captured");
        readSnapshot(session, source);
      }
      const { bytes, ...details } = change;
      const entry = decode({
        ...details,
        id: randomUUID(),
        phase: "captured",
        createdAt: session.now,
        expiresAt: session.now + retention,
        size: bytes.length,
        contentDigest: hash(bytes),
        threadId: scope.threadId,
        target: hash(scope.target),
        scope: binding(scope),
      });
      const maximum = Math.min(this.#options.maximumBytes ?? capacity, capacity);
      const victims = makeRoom(session, entry, maximum);
      const { db, key } = session;
      db.prepare("INSERT INTO snapshots (id,metadata,contents) VALUES (?,?,?)").run(
        entry.id,
        metadata(key, entry),
        sealed(key, "file/" + entry.id, bytes),
      );
      readSnapshot(session, entry);
      this.#record(entry, "captured");
      for (const victim of victims) this.#remove(db, victim);
      return entry.id;
    });
  }

  /** Only the guarded write's verified receipt can advance a pending capture. */
  confirm(
    scope: HistoryScope,
    id: string,
    newRevision: string,
    allowed: Allowed,
    afterBytes?: Uint8Array,
  ): Promise<void> {
    return this.#transaction(allowed, (session) => {
      const before = find(session, scope, id);
      check(before.phase === "captured");
      this.#confirm(session, before, newRevision, afterBytes);
    });
  }

  /** A verified write may have been dispatched by a now-retired grant.
   * Settle its capture in place without transferring access to the new grant. */
  reconcile(
    target: string,
    operationId: string,
    id: string,
    revision: string,
    bytes: Uint8Array,
    allowed: Allowed,
  ) {
    return this.#transaction(allowed, (session) => {
      const before = session.entries.find((entry) => entry.id === id);
      if (!before) return; // Expired, cleared or purged.
      check(before.operationId === operationId && before.target === hash(target));
      if (before.phase === "captured") this.#confirm(session, before, revision, bytes);
      else check(before.after === revision && before.afterDigest === hash(bytes));
    });
  }

  #confirm(session: Session, before: StoredEntry, newRevision: string, afterBytes?: Uint8Array) {
    readSnapshot(session, before);
    const entry = decode({
      ...before,
      after: newRevision,
      ...(afterBytes ? { afterDigest: hash(afterBytes) } : {}),
      phase: before.restoredFrom ? "restored" : "confirmed",
    });
    check(
      session.db
        .prepare("UPDATE snapshots SET metadata=? WHERE id=?")
        .run(metadata(session.key, entry), before.id).changes === 1,
    );
    this.#record(entry, entry.phase);
  }

  /** Only for a known refusal. An uncertain outcome remains pinned until reconciled. */
  discard(scope: HistoryScope, id: string, allowed: Allowed): Promise<void> {
    return this.#transaction(allowed, (session) => {
      // A refusal receipt may already have retired the capture in this transaction.
      if (!session.entries.some((row) => row.id === id)) return;
      const entry = find(session, scope, id);
      check(entry.phase === "captured");
      this.#remove(session.db, entry);
    });
  }

  /** The journal supplies opaque row IDs even while the host key is locked. */
  purge(entries: readonly { threadId: string; entryId: string; operationId: string }[]) {
    if (!entries.length) return;
    const db = openRecovery(this.#options.directory);
    try {
      db.transaction(() => {
        for (const { threadId, entryId, operationId } of entries) {
          db.prepare("DELETE FROM snapshots WHERE id=?").run(entryId);
          this.#options.record({ threadId, entryId, operationId, phase: "removed" });
        }
      })();
    } finally {
      db.close();
    }
  }

  clear(threadId: string): Promise<void> {
    if (!lstatSync(join(this.#options.directory, "history.sqlite"), { throwIfNoEntry: false }))
      return Promise.resolve();
    return this.#transaction(
      () => true,
      (session) => {
        for (const row of session.entries)
          if (row.threadId === threadId) this.#remove(session.db, row);
      },
    );
  }
}
