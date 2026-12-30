import { upgradeStashedDrafts } from "./threadDraftMigration";
import type { HostControlClient } from "@octant/client-runtime/host-control-client";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type {
  ThreadPurgeTombstone,
  ThreadRetentionState,
} from "@octant/contracts/thread-retention";
import {
  composerStashRecoveryKey,
  emptyComposerStashDraft,
  hasComposerStashContent,
  type ComposerStashDraft,
  type ComposerStashLocation,
} from "./composerStashDraft";

export interface SavedComposerDraft {
  readonly id: string;
  readonly source: ComposerStashLocation;
  readonly savedAt: number;
  readonly draft: ComposerStashDraft;
}

export interface ComposerDraftRecovery {
  readonly firstSend?: import("./firstSend").FirstSendReceipt;
  readonly location: ComposerStashLocation;
  readonly revision: string;
  /** Older recovery records had no date and sort below dated drafts. */
  readonly updatedAt?: number;
  /** The text the older draft store may still show if the window closed during the move. */
  readonly beforeText: string;
  readonly draft: ComposerStashDraft;
}

const DATABASE = "octant.composer.stash";
const SAVED = "saved";
const RECOVERED = "recovered";
type PurgedThread = Pick<ThreadPurgeTombstone, "mode"> & { readonly threadId: string };

function windowLock(windowId: string): string {
  return `octant.composer.window.${windowId}`;
}

async function holdWindow(windowId: string, signal: AbortSignal): Promise<void> {
  await navigator.locks?.request(windowLock(windowId), { mode: "shared", signal }, () => {
    if (signal.aborted) return;
    return new Promise<void>((resolve) =>
      signal.addEventListener("abort", () => resolve(), { once: true }),
    );
  });
}

function result<Value>(request: IDBRequest<Value>): Promise<Value> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function settled(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Draft storage was interrupted."));
  });
}

async function open(factory: IDBFactory): Promise<IDBDatabase> {
  const request = factory.open(DATABASE, 2);
  request.onupgradeneeded = ({ oldVersion }) => {
    if (oldVersion === 1) {
      const transaction = request.transaction;
      if (!transaction) throw new Error("Draft storage upgrade requires a transaction.");
      upgradeStashedDrafts(transaction.objectStore(SAVED), transaction.objectStore(RECOVERED));
      return;
    }
    const saved = request.result.createObjectStore(SAVED, { keyPath: "id" });
    saved.createIndex("host", "source.host");
    request.result.createObjectStore(RECOVERED);
  };
  return result(request);
}

async function inDraftStorage<Value>(
  factory: IDBFactory,
  mode: IDBTransactionMode,
  use: (saved: IDBObjectStore, recovered: IDBObjectStore) => Promise<Value>,
): Promise<Value> {
  const database = await open(factory);
  try {
    const transaction = database.transaction([SAVED, RECOVERED], mode);
    const done = settled(transaction);
    void done.catch(() => undefined);
    try {
      const value = await use(transaction.objectStore(SAVED), transaction.objectStore(RECOVERED));
      await done;
      return value;
    } catch (error) {
      // A synchronous clone error does not abort IndexedDB by itself.
      try {
        transaction.abort();
      } catch {
        // A request may already have aborted the transaction.
      }
      await done.catch(() => undefined);
      throw error;
    }
  } finally {
    database.close();
  }
}

function recovery(
  location: ComposerStashLocation,
  beforeText: string,
  draft: ComposerStashDraft,
): ComposerDraftRecovery {
  return {
    location,
    revision: globalThis.crypto.randomUUID(),
    updatedAt: Date.now(),
    beforeText,
    draft,
  };
}

async function readRecovery(
  store: IDBObjectStore,
  key: string,
): Promise<ComposerDraftRecovery | undefined> {
  return (await result(store.get(key))) as ComposerDraftRecovery | undefined;
}

async function recoverClosedWindows(factory: IDBFactory, host: string): Promise<void> {
  const locks = globalThis.navigator?.locks;
  if (locks === undefined) return;
  const records = await inDraftStorage(
    factory,
    "readonly",
    (_, recovered) => result(recovered.getAll()) as Promise<ComposerDraftRecovery[]>,
  );
  for (const record of records) {
    const { location, draft, revision } = record;
    const { windowId } = location;
    if (
      location.host !== host ||
      location.threadId !== null ||
      windowId === undefined ||
      !hasComposerStashContent(draft)
    ) {
      continue;
    }
    // A live renderer holds a shared lock for its window. The browser releases
    // it on close or crash, and two windows cannot publish the same recovery.
    await locks.request(windowLock(windowId), { ifAvailable: true }, (lock) => {
      if (lock === null) return;
      return inDraftStorage(factory, "readwrite", async (saved, recovered) => {
        const key = composerStashRecoveryKey(location);
        if ((await readRecovery(recovered, key))?.revision !== revision) return;
        saved.add({
          id: globalThis.crypto.randomUUID(),
          source: location,
          savedAt: record.updatedAt ?? 0,
          draft,
        } satisfies SavedComposerDraft);
        recovered.delete(key);
      });
    });
  }
}

interface ComposerDraftMove {
  readonly location: ComposerStashLocation;
  readonly expectedRevision: string | undefined;
  readonly beforeText: string;
  readonly stillCurrent: () => boolean;
}

const savedDraftListeners = new Set<() => void>();

/**
 * Hears when this window saves, restores or discards a draft, so a list of
 * saved drafts (the sidebar's Saved drafts) reads them again. Another window's
 * change is read when this window next takes focus.
 */
export function subscribeSavedComposerDrafts(listener: () => void): () => void {
  savedDraftListeners.add(listener);
  return () => {
    savedDraftListeners.delete(listener);
  };
}

function savedDraftsChanged<Value>(value: Value): Value {
  for (const listener of savedDraftListeners) listener();
  return value;
}

/** Replacing a preview expires its private origin, including explicitly saved drafts. */
export async function hasStoredComposerDrafts(): Promise<boolean> {
  if (globalThis.indexedDB === undefined) return false;
  return inDraftStorage(globalThis.indexedDB, "readonly", async (saved, recovered) => {
    const [count, records] = await Promise.all([
      result(saved.count()),
      result(recovered.getAll()) as Promise<ComposerDraftRecovery[]>,
    ]);
    // Completed moves can leave an empty recovery marker.
    return count > 0 || records.some((record) => hasComposerStashContent(record.draft));
  });
}

/** IndexedDB keeps the exact file bytes and serializes a move across renderer windows. */
export function createComposerStashStore(factory: IDBFactory) {
  return {
    list: async (host: string) => {
      await recoverClosedWindows(factory, host);
      return inDraftStorage(factory, "readonly", async (saved) => {
        const entries = (await result(saved.index("host").getAll(host))) as SavedComposerDraft[];
        return entries.sort((left, right) => right.savedAt - left.savedAt);
      });
    },
    readRecovery: (location: ComposerStashLocation) =>
      inDraftStorage(factory, "readonly", (_, recovered) =>
        readRecovery(recovered, composerStashRecoveryKey(location)),
      ),
    stash: (move: ComposerDraftMove, draft: ComposerStashDraft) =>
      inDraftStorage(factory, "readwrite", async (saved, recovered) => {
        const key = composerStashRecoveryKey(move.location);
        const previous = await readRecovery(recovered, key);
        if (previous?.revision !== move.expectedRevision || !move.stillCurrent()) return undefined;
        const entry: SavedComposerDraft = {
          id: globalThis.crypto.randomUUID(),
          source: move.location,
          savedAt: Date.now(),
          draft,
        };
        const cleared = recovery(move.location, move.beforeText, emptyComposerStashDraft());
        saved.add(entry);
        recovered.put(cleared, key);
        return { ...cleared, savedDraftId: entry.id };
      }).then(savedDraftsChanged),
    restore: (id: string, move: ComposerDraftMove, draft: ComposerStashDraft) =>
      inDraftStorage(factory, "readwrite", async (saved, recovered) => {
        const key = composerStashRecoveryKey(move.location);
        const [entry, previous] = await Promise.all([
          result(saved.get(id)) as Promise<SavedComposerDraft | undefined>,
          readRecovery(recovered, key),
        ]);
        if (
          entry?.source.host !== move.location.host ||
          previous?.revision !== move.expectedRevision ||
          !move.stillCurrent()
        ) {
          return undefined;
        }
        const restored = recovery(move.location, move.beforeText, draft);
        recovered.put(restored, key);
        saved.delete(id);
        return restored;
      }).then(savedDraftsChanged),
    revise: (
      previous: ComposerDraftRecovery,
      draft: ComposerStashDraft,
      beforeText: string,
      location = previous.location,
    ) =>
      inDraftStorage(factory, "readwrite", async (_, recovered) => {
        const key = composerStashRecoveryKey(previous.location);
        if ((await readRecovery(recovered, key))?.revision !== previous.revision) return undefined;
        const revised = recovery(location, beforeText, draft);
        recovered.put(revised, key);
        return revised;
      }),
    retire: (previous: ComposerDraftRecovery) =>
      inDraftStorage(factory, "readwrite", async (_, recovered) => {
        const key = composerStashRecoveryKey(previous.location);
        if ((await readRecovery(recovered, key))?.revision !== previous.revision) return false;
        recovered.delete(key);
        return true;
      }),
    discardNewTaskRecovery: (composerId: string, windowId?: string) =>
      inDraftStorage(factory, "readwrite", async (_, recovered) => {
        const records = (await result(recovered.getAll())) as ComposerDraftRecovery[];
        for (const { location } of records) {
          if (
            location.threadId === null &&
            location.composerId === composerId &&
            location.windowId === windowId
          ) {
            recovered.delete(composerStashRecoveryKey(location));
          }
        }
      }),
    discard: (id: string, host: string) =>
      inDraftStorage(factory, "readwrite", async (saved) => {
        const entry = (await result(saved.get(id))) as SavedComposerDraft | undefined;
        if (entry?.source.host === host) saved.delete(id);
      }).then(savedDraftsChanged),
    /**
     * Keep a New thread draft that is leaving its composer unsent, as a saved
     * draft, and drop the record that followed it while it was open. When
     * `stillCurrent` is given and returns false before the write commits,
     * nothing is written and `undefined` is returned so newer edits stay open.
     */
    keep: (
      location: ComposerStashLocation,
      draft: ComposerStashDraft,
      stillCurrent?: () => boolean,
    ) =>
      inDraftStorage(factory, "readwrite", async (saved, recovered) => {
        if (stillCurrent !== undefined && !stillCurrent()) return undefined;
        const entry: SavedComposerDraft = {
          id: globalThis.crypto.randomUUID(),
          source: location,
          savedAt: Date.now(),
          draft,
        };
        saved.add(entry);
        recovered.delete(composerStashRecoveryKey(location));
        return entry;
      }).then((entry) => (entry === undefined ? undefined : savedDraftsChanged(entry))),
    /**
     * Start following an open draft that no move has touched yet, so it
     * outlives a restart: a closed window's record becomes a saved draft
     * (`recoverClosedWindows`). A record already there is followed instead.
     */
    track: (location: ComposerStashLocation, draft: ComposerStashDraft) =>
      inDraftStorage(factory, "readwrite", async (_, recovered) => {
        const key = composerStashRecoveryKey(location);
        const existing = await readRecovery(recovered, key);
        if (existing !== undefined) return existing;
        const tracked = recovery(location, "", draft);
        recovered.put(tracked, key);
        return tracked;
      }),
    removePurgedThreads: (host: string, threads: ReadonlyArray<PurgedThread>) =>
      inDraftStorage(factory, "readwrite", async (saved, recovered) => {
        const purged = new Set(threads.map(({ mode, threadId }) => `${mode}:${threadId}`));
        const wasPurged = (location: ComposerStashLocation) =>
          location.host === host &&
          location.threadId !== null &&
          purged.has(`${location.mode}:${location.threadId}`);
        const [entries, records] = await Promise.all([
          result(saved.index("host").getAll(host)) as Promise<SavedComposerDraft[]>,
          result(recovered.getAll()) as Promise<ComposerDraftRecovery[]>,
        ]);
        for (const entry of entries) {
          if (wasPurged(entry.source)) saved.delete(entry.id);
        }
        for (const { location } of records) {
          if (wasPurged(location)) recovered.delete(composerStashRecoveryKey(location));
        }
      }).then(savedDraftsChanged),
  };
}

export type ComposerStashStore = ReturnType<typeof createComposerStashStore>;

export async function removePurgedComposerDrafts(
  host: string,
  threads: ReadonlyArray<PurgedThread>,
): Promise<void> {
  if (threads.length > 0 && globalThis.indexedDB !== undefined) {
    await createComposerStashStore(globalThis.indexedDB).removePurgedThreads(host, threads);
  }
}

export async function reconcileComposerStashPurges(
  host: string,
  readRetention: () => Promise<ThreadRetentionState | undefined>,
  signal?: AbortSignal,
): Promise<void> {
  if (globalThis.indexedDB === undefined || signal?.aborted) return;
  try {
    const retention = await readRetention();
    if (retention !== undefined && !signal?.aborted) {
      await removePurgedComposerDrafts(host, retention.tombstones);
    }
  } catch {
    // A failed read cannot establish that an existing draft may be removed.
  }
}

export function connectComposerStashWindow(
  windowId: string,
  client: Pick<HostControlClient, "readThreadRetention">,
  signal: AbortSignal,
): void {
  if (globalThis.indexedDB === undefined || signal.aborted) return;
  void holdWindow(windowId, signal).catch(() => undefined);
  const reconcilePurges = () => {
    // Navigation bootstraps can hide archived threads and Projects.
    void reconcileComposerStashPurges(LOCAL_HOST_ID, client.readThreadRetention, signal);
  };
  window.addEventListener("focus", reconcilePurges, { signal });
  reconcilePurges();
}

export async function discardComposerNewTaskRecovery(
  composerId: string,
  windowId?: string,
): Promise<void> {
  if (globalThis.indexedDB !== undefined) {
    await createComposerStashStore(globalThis.indexedDB).discardNewTaskRecovery(
      composerId,
      windowId,
    );
  }
}

/** First sends use the same transaction, file storage and purge pass as a restored
 * draft. Their private key keeps an unresolved send out of closed-window restores. */
export interface DraftTransaction {
  readonly read: (key: string) => Promise<ComposerDraftRecovery | undefined>;
  readonly pending: () => Promise<ReadonlyArray<ComposerDraftRecovery>>;
  readonly put: (key: string, record: ComposerDraftRecovery) => void;
  readonly remove: (key: string) => void;
  readonly save: (entry: SavedComposerDraft) => void;
}

export function withFirstSendDrafts<T>(use: (records: DraftTransaction) => Promise<T>): Promise<T> {
  return inDraftStorage(globalThis.indexedDB, "readwrite", async (saved, recovered) =>
    use({
      read: (key) => readRecovery(recovered, key),
      pending: () =>
        result(recovered.getAll(IDBKeyRange.bound("first-send:", "first-send;"))) as Promise<
          ComposerDraftRecovery[]
        >,
      put: (key, record) => {
        recovered.put(record, key);
      },
      remove: (key) => {
        recovered.delete(key);
      },
      save: (entry) => {
        saved.add(entry);
      },
    }),
  );
}

export function notifyDraftChange(): void {
  savedDraftsChanged(undefined);
}
