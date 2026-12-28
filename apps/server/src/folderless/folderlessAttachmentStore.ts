import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_SCOPE_DIRECTORIES } from "../attachments/threadAttachmentPaths";
import {
  decodeFolderlessAttachmentId,
  decodeThreadId,
  type ThreadId,
  type FolderlessAttachmentId,
} from "@octant/contracts";
import {
  ManagedAttachmentStore,
  MAX_MANAGED_ATTACHMENT_DISPLAY_NAME_LENGTH,
  sanitizeManagedAttachmentDisplayName,
  type ManagedAttachmentQueueResult,
  type QueuedAttachmentRelease,
} from "../attachments/managedAttachmentStore";

export const MAX_FOLDERLESS_ATTACHMENT_BYTES = 26_214_400;
export const MAX_FOLDERLESS_ATTACHMENT_DISPLAY_NAME_LENGTH =
  MAX_MANAGED_ATTACHMENT_DISPLAY_NAME_LENGTH;

export class FolderlessAttachmentTooLarge extends Error {
  readonly category = "too-large" as const;

  constructor(readonly byteLength: number) {
    super(
      `Attachment is too large (${byteLength} bytes). The maximum size is ${MAX_FOLDERLESS_ATTACHMENT_BYTES} bytes.`,
    );
    this.name = "FolderlessAttachmentTooLarge";
  }
}

export class FolderlessAttachmentInvalidDisplayName extends Error {
  readonly category = "invalid" as const;

  constructor(message: string) {
    super(message);
    this.name = "FolderlessAttachmentInvalidDisplayName";
  }
}

export class FolderlessAttachmentEmpty extends Error {
  readonly category = "invalid" as const;

  constructor() {
    super("Attachment must not be empty.");
    this.name = "FolderlessAttachmentEmpty";
  }
}

export interface FolderlessAttachmentStaged {
  readonly folderlessThreadId: ThreadId;
  readonly folderlessAttachmentId: FolderlessAttachmentId;
  readonly displayName: string;
  readonly size: number;
  readonly hash: string;
  readonly stagedAt: string;
}

export interface FolderlessAttachmentFinalized {
  readonly folderlessThreadId: ThreadId;
  readonly folderlessAttachmentId: FolderlessAttachmentId;
  readonly displayName: string;
  readonly size: number;
  readonly hash: string;
  readonly finalizedAt: string;
}

export interface FolderlessAttachmentRecoveryOptions {
  readonly isFinalizedAttachmentReferenced?: (
    threadId: ThreadId,
    attachmentId: FolderlessAttachmentId,
  ) => boolean;
}

function folderlessManagedStore(dataDirectory: string): ManagedAttachmentStore {
  return new ManagedAttachmentStore(dataDirectory, {
    scopesDirectory: THREAD_SCOPE_DIRECTORIES[THREAD_ROUTE.text],
    maxBytes: MAX_FOLDERLESS_ATTACHMENT_BYTES,
    decodeScopeId: (value) => String(decodeThreadId(value)),
    decodeAttachmentId: (value) => String(decodeFolderlessAttachmentId(value)),
    tooLarge: (byteLength) => new FolderlessAttachmentTooLarge(byteLength),
    empty: () => new FolderlessAttachmentEmpty(),
    invalidDisplayName: (message) => new FolderlessAttachmentInvalidDisplayName(message),
  });
}

export function sanitizeFolderlessAttachmentDisplayName(name: string): string {
  return sanitizeManagedAttachmentDisplayName(
    name,
    (message) => new FolderlessAttachmentInvalidDisplayName(message),
  );
}

/**
 * Chat's attachment bytes. The file handling — staging, digest-checked
 * finalization, confinement to a plain directory under the managed root, and
 * crash recovery — lives in the shared managed store; this class is the Chat
 * boundary that decodes Chat's own identifiers and keeps Chat's error types.
 */
export class FolderlessAttachmentStore {
  readonly #store: ManagedAttachmentStore;

  constructor(dataDirectory: string) {
    this.#store = folderlessManagedStore(dataDirectory);
  }

  async stage(input: {
    readonly folderlessThreadId: ThreadId;
    readonly folderlessAttachmentId: FolderlessAttachmentId;
    readonly displayName: string;
    readonly bytes: Uint8Array;
    readonly signal?: AbortSignal;
  }): Promise<FolderlessAttachmentStaged> {
    const staged = await this.#store.stage({
      scopeId: String(input.folderlessThreadId),
      attachmentId: String(input.folderlessAttachmentId),
      displayName: input.displayName,
      bytes: input.bytes,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    return {
      folderlessThreadId: decodeThreadId(staged.scopeId),
      folderlessAttachmentId: decodeFolderlessAttachmentId(staged.attachmentId),
      displayName: staged.displayName,
      size: staged.size,
      hash: staged.hash,
      stagedAt: staged.stagedAt,
    };
  }

  async finalize(staged: FolderlessAttachmentStaged): Promise<FolderlessAttachmentFinalized> {
    const finalized = await this.#store.finalize({
      scopeId: String(staged.folderlessThreadId),
      attachmentId: String(staged.folderlessAttachmentId),
      displayName: staged.displayName,
      size: staged.size,
      hash: staged.hash,
      stagedAt: staged.stagedAt,
    });
    return {
      folderlessThreadId: decodeThreadId(finalized.scopeId),
      folderlessAttachmentId: decodeFolderlessAttachmentId(finalized.attachmentId),
      displayName: finalized.displayName,
      size: finalized.size,
      hash: finalized.hash,
      finalizedAt: finalized.finalizedAt,
    };
  }

  /** Whether the finalized attachment under this id holds exactly these bytes. */
  async holdsSame(input: {
    readonly folderlessThreadId: ThreadId;
    readonly folderlessAttachmentId: FolderlessAttachmentId;
    readonly displayName: string;
    readonly bytes: Uint8Array;
  }): Promise<boolean> {
    return (
      (await this.#store.finalizedRepeat({
        scopeId: String(input.folderlessThreadId),
        attachmentId: String(input.folderlessAttachmentId),
        displayName: input.displayName,
        bytes: input.bytes,
      })) !== undefined
    );
  }

  read(finalized: FolderlessAttachmentFinalized): Promise<Uint8Array> {
    return this.#store.read({
      scopeId: String(finalized.folderlessThreadId),
      attachmentId: String(finalized.folderlessAttachmentId),
      displayName: finalized.displayName,
      size: finalized.size,
      hash: finalized.hash,
      finalizedAt: finalized.finalizedAt,
    });
  }

  remove(threadId: ThreadId, attachmentId: FolderlessAttachmentId): Promise<void> {
    return this.#store.remove(String(threadId), String(attachmentId));
  }

  /** The caller supplies finalized references from Chat's authorized projection. */
  claimQueued(
    threadId: ThreadId,
    ownerId: string,
    references: ReadonlyArray<FolderlessAttachmentFinalized>,
  ): ManagedAttachmentQueueResult {
    return this.restoreQueuedOwnership(threadId, ownerId, references);
  }

  restoreQueuedOwnership(
    threadId: ThreadId,
    ownerId: string,
    references: ReadonlyArray<FolderlessAttachmentFinalized>,
  ): ManagedAttachmentQueueResult {
    return this.#store.pinQueued(
      String(threadId),
      ownerId,
      references.map((ref) => ({
        scopeId: String(ref.folderlessThreadId),
        attachmentId: String(ref.folderlessAttachmentId),
        displayName: ref.displayName,
        size: ref.size,
        hash: ref.hash,
        finalizedAt: ref.finalizedAt,
      })),
    );
  }

  prepareQueued(threadId: ThreadId, ownerId: string): Promise<ManagedAttachmentQueueResult> {
    return this.#store.verifyQueued(String(threadId), ownerId);
  }

  releaseQueued(
    threadId: ThreadId,
    ownerId: string,
    options: QueuedAttachmentRelease<FolderlessAttachmentId>,
  ): Promise<ManagedAttachmentQueueResult> {
    return this.#store.releaseQueued(
      String(threadId),
      ownerId,
      options.disposition === "removed"
        ? {
            disposition: "removed",
            isTurnOwned: (id) => options.isTurnOwned(decodeFolderlessAttachmentId(id)),
          }
        : options,
    );
  }

  isQueued(threadId: ThreadId, attachmentId: FolderlessAttachmentId): boolean {
    return this.#store.isQueued(String(threadId), String(attachmentId));
  }

  recover(options: FolderlessAttachmentRecoveryOptions = {}): Promise<void> {
    const isReferenced = options.isFinalizedAttachmentReferenced;
    return this.#store.recover(
      isReferenced === undefined
        ? {}
        : {
            isFinalizedAttachmentReferenced: (scopeId, attachmentId) =>
              isReferenced(decodeThreadId(scopeId), decodeFolderlessAttachmentId(attachmentId)),
          },
    );
  }

  hasTemporaryFiles(): Promise<boolean> {
    return this.#store.hasTemporaryFiles();
  }

  purgeThread(threadId: ThreadId): Promise<void> {
    return this.#store.purgeScope(String(threadId));
  }
}
