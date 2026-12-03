import { createHash } from "node:crypto";
import { Schema } from "effect";
import { CANVAS_DESIGN_ASSET_MAX_BYTES, ProjectId } from "@octant/contracts";
import { ManagedAttachmentStore } from "../attachments/managedAttachmentStore";
import type { CanvasDesignAssetRead } from "./canvasDesignAssets";

const decodeProjectId = Schema.decodeUnknownSync(ProjectId);
const decodeDigest = Schema.decodeUnknownSync(
  Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
);

/**
 * How long a copy kept for a block that is still being written is spared by
 * a sweep that finds no Canvas naming it: an agent's create or revise keeps
 * the bytes first and commits the version a moment later.
 */
const UNNAMED_GRACE_MS = 10 * 60 * 1000;

export type CanvasKeptImageOutcome =
  | { readonly status: "kept"; readonly sha256: string; readonly byteLength: number }
  | { readonly status: "refused"; readonly reason: string };

/**
 * The pictures image blocks name by `keptImage`, kept apart from the journal:
 * one managed scope per Project, each picture named by its SHA-256. A copy is
 * made when an agent writes a block from a file in its thread's folder, so
 * the picture outlives the file and the worktree; every read checks the bytes
 * against the digest and size the block names, so a reader sees exactly what
 * was kept or nothing. A sweep removes the copies no Canvas still names, at
 * start and after a purge, so a purged Canvas's screenshots go with it.
 */
export class CanvasKeptImageStore {
  readonly #store: ManagedAttachmentStore;
  readonly #now: () => number;
  /** Copies kept for a write that may not be committed yet, by `${projectId}/${sha256}`. */
  readonly #recent = new Map<string, number>();

  constructor(dataDirectory: string, options: { readonly now?: () => number } = {}) {
    this.#now = options.now ?? Date.now;
    this.#store = new ManagedAttachmentStore(dataDirectory, {
      scopesDirectory: "canvas-kept-images",
      maxBytes: CANVAS_DESIGN_ASSET_MAX_BYTES,
      decodeScopeId: (value) => String(decodeProjectId(value)),
      decodeAttachmentId: (value) => decodeDigest(value),
      tooLarge: (byteLength) =>
        new Error(`A kept image of ${String(byteLength)} bytes is over the image cap.`),
      empty: () => new Error("A kept image must not be empty."),
      invalidDisplayName: (message) => new Error(message),
    });
  }

  /**
   * Keep these bytes with the Project and name them. Keeping is idempotent:
   * the same picture written twice is one verified copy.
   */
  async keep(projectId: string, bytes: Uint8Array): Promise<CanvasKeptImageOutcome> {
    if (bytes.byteLength === 0) return { status: "refused", reason: "The picture is empty." };
    if (bytes.byteLength > CANVAS_DESIGN_ASSET_MAX_BYTES) {
      return {
        status: "refused",
        reason: `The picture is over the ${String(CANVAS_DESIGN_ASSET_MAX_BYTES / (1024 * 1024))} MB image cap.`,
      };
    }
    // Named by content, so a picture written twice is the copy already kept.
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const held = await this.read({
      projectId,
      sha256,
      byteLength: bytes.byteLength,
      maximumBytes: CANVAS_DESIGN_ASSET_MAX_BYTES,
    });
    if (held.status !== "read") {
      // A damaged copy under this digest is replaced rather than trusted.
      if (this.#store.attachmentIdsInScope(projectId).has(sha256)) {
        await this.#store.remove(projectId, sha256);
      }
      const staged = await this.#store.stage({
        scopeId: projectId,
        attachmentId: sha256,
        displayName: "kept-image",
        bytes,
      });
      await this.#store.finalize(staged);
    }
    this.#recent.set(`${projectId}/${sha256}`, this.#now());
    return { status: "kept", sha256, byteLength: bytes.byteLength };
  }

  /** The kept bytes, or why there are none; never another picture's bytes. */
  async read(input: {
    readonly projectId: string;
    readonly sha256: string;
    readonly byteLength: number;
    readonly maximumBytes: number;
  }): Promise<CanvasDesignAssetRead> {
    if (input.byteLength > input.maximumBytes)
      return { status: "unavailable", reason: "too-large" };
    try {
      const bytes = await this.#store.read({
        scopeId: input.projectId,
        attachmentId: input.sha256,
        displayName: "kept-image",
        size: input.byteLength,
        hash: input.sha256,
        finalizedAt: "",
      });
      return { status: "read", bytes };
    } catch {
      return { status: "unavailable", reason: "missing" };
    }
  }

  /**
   * Remove every copy no Canvas names, sparing one kept moments ago for a
   * write still on its way to the journal.
   */
  async sweep(isNamed: (projectId: string, sha256: string) => boolean): Promise<void> {
    const now = this.#now();
    for (const [key, keptAt] of this.#recent) {
      if (now - keptAt > UNNAMED_GRACE_MS) this.#recent.delete(key);
    }
    await this.#store.recover({
      isFinalizedAttachmentReferenced: (projectId, sha256) =>
        this.#recent.has(`${projectId}/${sha256}`) || isNamed(projectId, sha256),
    });
  }
}
