/** Local recovery only: drafts are never messages, journal entries or provider context. */
export interface EditorDraftStore {
  readonly read: (key: string) => string | undefined;
  readonly write: (key: string, value: string) => void;
  readonly clear: (key: string) => void;
  readonly error?: () => string | undefined;
  readonly subscribeError?: (listener: (error: string | undefined) => void) => () => void;
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface PendingDraft {
  readonly value: string;
  timer: ReturnType<typeof setTimeout> | undefined;
  readonly flush: () => void;
}

const DEFAULT_EDITOR_DRAFT_DEBOUNCE_MS = 250;

// Pending debounced writes are indexed by `(storage, fullKey)` so independent
// stores for the same scope (e.g. editor and workspace replace) observe
// uncommitted edits synchronously and a clear from one store cancels pending
// writes from another. Global page-lifecycle listeners stay installed only
// while at least one write is pending, preventing per-mount listener leaks.
const pendingByStorage = new WeakMap<DraftStorage, Map<string, PendingDraft>>();
const activeFlushers = new Set<() => void>();
let flushListenersInstalled = false;

function flushAllPending(): void {
  for (const flush of [...activeFlushers]) flush();
}

function onDocumentVisibilityChange(): void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    flushAllPending();
  }
}

function syncGlobalFlushListeners(): void {
  if (typeof window === "undefined") return;
  if (activeFlushers.size > 0 && !flushListenersInstalled) {
    flushListenersInstalled = true;
    window.addEventListener("pagehide", flushAllPending);
    window.addEventListener("beforeunload", flushAllPending);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onDocumentVisibilityChange);
    }
  } else if (activeFlushers.size === 0 && flushListenersInstalled) {
    flushListenersInstalled = false;
    window.removeEventListener("pagehide", flushAllPending);
    window.removeEventListener("beforeunload", flushAllPending);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onDocumentVisibilityChange);
    }
  }
}

function pendingMapFor(target: DraftStorage): Map<string, PendingDraft> {
  let map = pendingByStorage.get(target);
  if (map === undefined) {
    map = new Map();
    pendingByStorage.set(target, map);
  }
  return map;
}

function cancelPending(target: DraftStorage | undefined, storageKey: string): void {
  if (target === undefined) return;
  const map = pendingByStorage.get(target);
  const existing = map?.get(storageKey);
  if (existing === undefined) return;
  if (existing.timer !== undefined) {
    clearTimeout(existing.timer);
    existing.timer = undefined;
  }
  activeFlushers.delete(existing.flush);
  map?.delete(storageKey);
  syncGlobalFlushListeners();
}

/**
 * Where a Code controller keeps its editors' draft store for one server. The
 * first editor that opens makes the store, so this module loads with the
 * editor rather than with the app; every later editor of that controller gets
 * the same store, as when the controller made it at start.
 */
export interface EditorDraftSlot {
  readonly scope: string;
}

const storesBySlot = new WeakMap<EditorDraftSlot, EditorDraftStore>();

/**
 * The draft store an editor uses: one a test or fixture injected, else the
 * controller's own, made on first use. Undefined when there is neither.
 */
export function editorDraftsOf(controller: {
  readonly editorDrafts?: EditorDraftStore | undefined;
  readonly editorDraftSlot?: EditorDraftSlot | undefined;
}): EditorDraftStore | undefined {
  if (controller.editorDrafts !== undefined) return controller.editorDrafts;
  const slot = controller.editorDraftSlot;
  if (slot === undefined) return undefined;
  let store = storesBySlot.get(slot);
  if (store === undefined) {
    store = createEditorDraftStore(slot.scope);
    storesBySlot.set(slot, store);
  }
  return store;
}

/** The editor's `draftStore` prop, left out when there is no store. */
export function draftStoreProp(store: EditorDraftStore | undefined): {
  readonly draftStore?: EditorDraftStore;
} {
  return store === undefined ? {} : { draftStore: store };
}

export function createEditorDraftStore(
  scope: string,
  storage?: DraftStorage,
  options?: { readonly persistDebounceMs?: number },
): EditorDraftStore {
  const memory = new Map<string, string>();
  const unpersisted = new Set<string>();
  const errorListeners = new Set<(error: string | undefined) => void>();
  let failure: string | undefined;
  let lastNotifiedError: string | undefined;
  const prefix = `octant.editor-drafts.v1:${encodeURIComponent(scope)}:`;
  const keyFor = (key: string) => prefix + encodeURIComponent(key);
  const currentError = (): string | undefined =>
    unpersisted.size > 0
      ? "Your edits are held in this window only. Save before closing it."
      : failure;
  const notifyError = (): void => {
    const next = currentError();
    if (next === lastNotifiedError) return;
    lastNotifiedError = next;
    for (const listener of [...errorListeners]) listener(next);
  };
  const backing = (): DraftStorage | undefined => {
    try {
      return storage ?? globalThis.localStorage;
    } catch {
      return undefined;
    }
  };
  const isLiveBrowserStorage = () => {
    try {
      return storage === undefined && globalThis.localStorage !== undefined;
    } catch {
      return false;
    }
  };
  const debounceMs =
    options?.persistDebounceMs ??
    (isLiveBrowserStorage() && import.meta.env.MODE !== "test"
      ? DEFAULT_EDITOR_DRAFT_DEBOUNCE_MS
      : 0);

  const persistKey = (key: string, value: string, target: DraftStorage | undefined): void => {
    try {
      if (target === undefined) throw new Error("unavailable");
      target.setItem(keyFor(key), value);
      unpersisted.delete(key);
      failure = undefined;
    } catch {
      unpersisted.add(key);
      failure = "Your edits are held in this window only. Save before closing it.";
    }
    notifyError();
  };

  return {
    read(key: string): string | undefined {
      const target = backing();
      const storageKey = keyFor(key);
      const pending =
        target === undefined ? undefined : pendingByStorage.get(target)?.get(storageKey);
      if (pending !== undefined) {
        memory.set(key, pending.value);
        return pending.value;
      }
      if (unpersisted.has(key)) return memory.get(key);
      try {
        const value = target?.getItem(storageKey);
        if (value !== null && value !== undefined) {
          memory.set(key, value);
          return value;
        }
        memory.delete(key);
      } catch {
        failure = "Draft recovery is unavailable on this device.";
        notifyError();
      }
      return memory.get(key);
    },
    write(key: string, value: string): void {
      memory.set(key, value);
      const target = backing();
      const storageKey = keyFor(key);
      cancelPending(target, storageKey);
      if (debounceMs > 0 && target !== undefined) {
        const map = pendingMapFor(target);
        const entry: PendingDraft = {
          value,
          timer: undefined,
          flush: () => {
            if (entry.timer !== undefined) {
              clearTimeout(entry.timer);
              entry.timer = undefined;
            }
            activeFlushers.delete(entry.flush);
            if (map.get(storageKey) === entry) map.delete(storageKey);
            syncGlobalFlushListeners();
            persistKey(key, value, target);
          },
        };
        map.set(storageKey, entry);
        activeFlushers.add(entry.flush);
        syncGlobalFlushListeners();
        entry.timer = setTimeout(entry.flush, debounceMs);
        return;
      }
      persistKey(key, value, target);
    },
    clear(key: string): void {
      const target = backing();
      const storageKey = keyFor(key);
      cancelPending(target, storageKey);
      memory.delete(key);
      unpersisted.delete(key);
      try {
        target?.removeItem(storageKey);
        failure = undefined;
      } catch {
        failure = "The recovery copy could not be removed. It may return after restart.";
      }
      notifyError();
    },
    error: currentError,
    subscribeError(listener) {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
  };
}
