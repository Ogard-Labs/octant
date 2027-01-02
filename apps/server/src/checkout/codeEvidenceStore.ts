import { createHash, randomUUID } from "node:crypto";
import {
  MAX_CODE_OPERATION_EVIDENCE_BYTES,
  decodeCodeEvidenceReference,
  type CodeEvidenceReference,
  type ThreadId,
} from "@octant/contracts";
import type { SqliteConnection, SqliteStatement } from "../persistence/sqlitePort";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const DEFAULT_MAX_STORED_BYTES = 512 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 100_000;

export class CodeEvidenceCapacityExceeded extends Error {
  readonly category = "capacity" as const;
  override readonly name = "CodeEvidenceCapacityExceeded";

  constructor() {
    super("Code evidence storage capacity is exhausted.");
  }
}

export class CodeEvidenceStore {
  readonly #connection: SqliteConnection;
  readonly #newContentId: () => string;
  readonly #clock: () => string;
  readonly #maxStoredBytes: number;
  readonly #maxEntries: number;
  readonly #findByDigest: SqliteStatement;
  readonly #insert: SqliteStatement;
  readonly #findById: SqliteStatement;
  readonly #keepThread: SqliteStatement;
  #storedBytes = 0;
  #entryCount = 0;

  constructor(options: {
    readonly connection: SqliteConnection;
    readonly newContentId?: () => string;
    readonly clock?: () => string;
    readonly maxStoredBytes?: number;
    readonly maxEntries?: number;
  }) {
    this.#connection = options.connection;
    this.#newContentId = options.newContentId ?? randomUUID;
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#maxStoredBytes = options.maxStoredBytes ?? DEFAULT_MAX_STORED_BYTES;
    this.#maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    // Prepared once: a streamed reply stores evidence many times a second.
    this.#findByDigest = this.#connection.prepare(
      `SELECT content_id, body_text, byte_length
         FROM checkout_evidence_content_store
         WHERE digest = ?
         LIMIT 1`,
    );
    this.#insert = this.#connection.prepare(
      `INSERT INTO checkout_evidence_content_store
          (content_id, body_text, digest, byte_length, created_at)
         VALUES (?, ?, ?, ?, ?)`,
    );
    this.#findById = this.#connection.prepare(
      `SELECT body_text, digest, byte_length
         FROM checkout_evidence_content_store
         WHERE content_id = ?`,
    );
    this.#keepThread = this.#connection.prepare(
      `INSERT OR IGNORE INTO checkout_evidence_thread_store (thread_id, content_id)
         VALUES (?, ?)`,
    );
    this.reconcileCapacity();
  }

  /** Re-read accounting after an owning transaction rolls back an admitted put. */
  reconcileCapacity(): void {
    const capacity = this.#connection
      .prepare(
        `SELECT COUNT(*) AS entry_count, COALESCE(SUM(byte_length), 0) AS stored_bytes
         FROM checkout_evidence_content_store`,
      )
      .get() as { readonly entry_count: number; readonly stored_bytes: number };
    this.#entryCount = capacity.entry_count;
    this.#storedBytes = capacity.stored_bytes;
  }

  /**
   * `sentFor` is the thread a text was sent for before any record names it.
   * Some are never named, such as a typed answer, and a purge of that thread
   * finds them by this alone.
   */
  put(
    content: string,
    metadata?: { readonly truncated?: boolean; readonly sentFor?: ThreadId },
  ): CodeEvidenceReference {
    const reference = this.#store(content, metadata);
    if (metadata?.sentFor !== undefined)
      this.#keepThread.run(metadata.sentFor, reference.contentId);
    return reference;
  }

  #store(content: string, metadata?: { readonly truncated?: boolean }): CodeEvidenceReference {
    const bytes = encoder.encode(content);
    if (bytes.byteLength > MAX_CODE_OPERATION_EVIDENCE_BYTES) {
      throw new Error("Code evidence exceeds the bounded content limit.");
    }
    const digest = createHash("sha256").update(bytes).digest("hex");
    const existing = this.#findByDigest.get(digest) as
      | { readonly content_id: string; readonly body_text: string; readonly byte_length: number }
      | undefined;
    if (existing !== undefined) {
      const existingBytes = encoder.encode(existing.body_text);
      if (
        existing.byte_length !== bytes.byteLength ||
        existingBytes.byteLength !== bytes.byteLength ||
        existing.body_text !== content
      ) {
        throw new Error("Code evidence digest collision was rejected.");
      }
      return decodeCodeEvidenceReference({
        contentId: existing.content_id,
        digest,
        byteLength: bytes.byteLength,
        ...(metadata?.truncated === true ? { truncated: true } : {}),
      });
    }
    if (
      this.#entryCount >= this.#maxEntries ||
      this.#storedBytes + bytes.byteLength > this.#maxStoredBytes
    ) {
      throw new CodeEvidenceCapacityExceeded();
    }
    const reference = decodeCodeEvidenceReference({
      contentId: this.#newContentId(),
      digest,
      byteLength: bytes.byteLength,
      ...(metadata?.truncated === true ? { truncated: true } : {}),
    });
    this.#insert.run(
      reference.contentId,
      content,
      reference.digest,
      reference.byteLength,
      this.#clock(),
    );
    this.#entryCount += 1;
    this.#storedBytes += bytes.byteLength;
    return reference;
  }

  read(reference: CodeEvidenceReference): string | undefined {
    const row = this.#findById.get(reference.contentId) as
      | { readonly body_text: string; readonly digest: string; readonly byte_length: number }
      | undefined;
    if (row === undefined) return undefined;
    try {
      const bytes = encoder.encode(row.body_text);
      if (
        row.byte_length !== reference.byteLength ||
        row.digest !== reference.digest ||
        bytes.byteLength !== reference.byteLength ||
        createHash("sha256").update(bytes).digest("hex") !== reference.digest
      ) {
        return undefined;
      }
      return decoder.decode(bytes);
    } catch {
      return undefined;
    }
  }
}
