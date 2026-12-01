/** Local recovery only: drafts are never messages, journal entries or provider context. */
export interface EditorDraftStore {
  readonly read: (key: string) => string | undefined;
  readonly write: (key: string, value: string) => void;
  readonly clear: (key: string) => void;
  readonly error?: () => string | undefined;
}

const DEFAULT_EDITOR_DRAFT_DEBOUNCE_MS = 250;

export function createEditorDraftStore(
  scope: string,
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  options?: { readonly persistDebounceMs?: number },
): EditorDraftStore {
  const memory = new Map<string, string>();
  const unpersisted = new Set<string>();
  const pendingWrites = new Set<string>();
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let failure: string | undefined;
  const prefix = `octant.editor-drafts.v1:${encodeURIComponent(scope)}:`;
  const keyFor = (key: string) => prefix + encodeURIComponent(key);
  const backing = () => {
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

  const persistKey = (key: string, value: string): void => {
    try {
      const target = backing();
      if (target === undefined) throw new Error("unavailable");
      target.setItem(keyFor(key), value);
      unpersisted.delete(key);
      failure = undefined;
    } catch {
      unpersisted.add(key);
      failure = "Your edits are held in this window only. Save before closing it.";
    }
  };

  const flush = (): void => {
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer);
      flushTimer = undefined;
    }
    if (pendingWrites.size === 0) return;
    const keys = [...pendingWrites];
    pendingWrites.clear();
    for (const key of keys) {
      const value = memory.get(key);
      if (value !== undefined) persistKey(key, value);
    }
  };

  if (debounceMs > 0 && typeof window !== "undefined") {
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flush();
      });
    }
  }

  return {
    read(key: string): string | undefined {
      if (unpersisted.has(key) || pendingWrites.has(key)) return memory.get(key);
      try {
        const value = backing()?.getItem(keyFor(key));
        if (value !== null && value !== undefined) {
          memory.set(key, value);
          return value;
        }
        memory.delete(key);
      } catch {
        failure = "Draft recovery is unavailable on this device.";
      }
      return memory.get(key);
    },
    write(key: string, value: string): void {
      memory.set(key, value);
      if (debounceMs > 0) {
        pendingWrites.add(key);
        if (flushTimer !== undefined) clearTimeout(flushTimer);
        flushTimer = setTimeout(flush, debounceMs);
        return;
      }
      persistKey(key, value);
    },
    clear(key: string): void {
      memory.delete(key);
      unpersisted.delete(key);
      pendingWrites.delete(key);
      try {
        backing()?.removeItem(keyFor(key));
        failure = undefined;
      } catch {
        failure = "The recovery copy could not be removed. It may return after restart.";
      }
    },
    error: () =>
      unpersisted.size > 0
        ? "Your edits are held in this window only. Save before closing it."
        : failure,
  };
}
