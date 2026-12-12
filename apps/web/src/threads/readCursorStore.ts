/**
 * Per-thread record of activity the user has seen. It is shared by Chat and
 * Code: unread has the same product meaning in both surfaces.
 */
export interface ReadCursorStore<ThreadId> {
  readonly getSnapshot: () => ReadonlyMap<string, number>;
  readonly getMarkedUnread: () => ReadonlySet<string>;
  readonly mark: (threadId: ThreadId, sequence: number) => void;
  readonly markDeferred: (threadId: ThreadId, sequence: number) => void;
  readonly unmark: (threadId: ThreadId) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

const MAX_TRACKED_THREADS = 500;
const PERSIST_DELAY_MS = 250;

interface CursorState {
  readonly cursors: Map<string, number>;
  readonly markedUnread: Set<string>;
  readonly order: string[];
}

type PendingChange =
  | { readonly kind: "mark"; readonly key: string; readonly sequence: number }
  | { readonly kind: "unmark"; readonly key: string };

function emptyState(): CursorState {
  return { cursors: new Map(), markedUnread: new Set(), order: [] };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRaw(storage: Pick<Storage, "getItem"> | undefined, storageKey: string): string | null {
  if (storage === undefined) return null;
  try {
    return storage.getItem(storageKey);
  } catch {
    return null;
  }
}

function parseState(raw: string | null): CursorState {
  if (raw === null) return emptyState();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return emptyState();
    const cursors = new Map<string, number>();
    if (isRecord(parsed.cursors)) {
      for (const [threadId, sequence] of Object.entries(parsed.cursors)) {
        if (typeof sequence === "number" && Number.isFinite(sequence))
          cursors.set(threadId, sequence);
      }
    }
    const markedUnread = new Set<string>();
    if (Array.isArray(parsed.markedUnread)) {
      for (const entry of parsed.markedUnread)
        if (typeof entry === "string") markedUnread.add(entry);
    }
    for (const key of markedUnread) cursors.delete(key);
    const order = Array.isArray(parsed.order)
      ? parsed.order.filter((entry): entry is string => typeof entry === "string")
      : [...cursors.keys(), ...markedUnread];
    return limitState({ cursors, markedUnread, order });
  } catch {
    return emptyState();
  }
}

function limitState(state: CursorState): CursorState {
  const keys = new Set([...state.cursors.keys(), ...state.markedUnread]);
  const order = state.order.filter((key) => keys.has(key));
  for (const key of keys) if (!order.includes(key)) order.push(key);
  const retained = new Set(order.slice(-MAX_TRACKED_THREADS));
  return {
    cursors: new Map([...state.cursors].filter(([key]) => retained.has(key))),
    markedUnread: new Set([...state.markedUnread].filter((key) => retained.has(key))),
    order: order.filter((key) => retained.has(key)),
  };
}

function touch(order: ReadonlyArray<string>, key: string): string[] {
  return [...order.filter((candidate) => candidate !== key), key];
}

function applyChange(state: CursorState, change: PendingChange): CursorState {
  const cursors = new Map(state.cursors);
  const markedUnread = new Set(state.markedUnread);
  if (change.kind === "mark") {
    if (change.sequence <= (cursors.get(change.key) ?? 0) && !markedUnread.has(change.key)) {
      return state;
    }
    if (change.sequence > (cursors.get(change.key) ?? 0)) cursors.set(change.key, change.sequence);
    markedUnread.delete(change.key);
  } else {
    cursors.delete(change.key);
    markedUnread.add(change.key);
  }
  return limitState({ cursors, markedUnread, order: touch(state.order, change.key) });
}

function sameState(first: CursorState, second: CursorState): boolean {
  if (
    first.cursors.size !== second.cursors.size ||
    first.markedUnread.size !== second.markedUnread.size
  ) {
    return false;
  }
  for (const [key, sequence] of first.cursors)
    if (second.cursors.get(key) !== sequence) return false;
  for (const key of first.markedUnread) if (!second.markedUnread.has(key)) return false;
  return true;
}

function changedKeys(first: CursorState, second: CursorState): ReadonlySet<string> {
  const keys = new Set([
    ...first.cursors.keys(),
    ...first.markedUnread,
    ...second.cursors.keys(),
    ...second.markedUnread,
  ]);
  const changed = new Set<string>();
  for (const key of keys) {
    if (
      first.cursors.get(key) !== second.cursors.get(key) ||
      first.markedUnread.has(key) !== second.markedUnread.has(key)
    ) {
      changed.add(key);
    }
  }
  return changed;
}

function encode(state: CursorState): string {
  return JSON.stringify({
    version: 2,
    cursors: Object.fromEntries(state.cursors),
    markedUnread: [...state.markedUnread],
    order: state.order,
  });
}

export function createReadCursorStore<ThreadId>(options: {
  readonly storageKey: string;
  readonly storage?: Pick<Storage, "getItem" | "setItem"> | undefined;
}): ReadCursorStore<ThreadId> {
  const usesDefaultStorage = !("storage" in options);
  const storage = (() => {
    if ("storage" in options) return options.storage;
    try {
      return globalThis.localStorage;
    } catch {
      return undefined;
    }
  })();
  let persistedRaw = readRaw(storage, options.storageKey);
  let persistedState = parseState(persistedRaw);
  let state = persistedState;
  const pending: PendingChange[] = [];
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const announce = () => {
    for (const listener of listeners) listener();
  };
  const flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (storage === undefined || pending.length === 0) return;
    try {
      // Skip re-parsing the persisted map when storage still holds the exact
      // payload we last wrote or restored, while still merging any external
      // write that landed before its async `storage` event reached this window.
      const latestRaw = storage.getItem(options.storageKey);
      let persisted = latestRaw === persistedRaw ? persistedState : parseState(latestRaw);
      for (const change of pending) persisted = applyChange(persisted, change);
      const encoded = encode(persisted);
      storage.setItem(options.storageKey, encoded);
      persistedRaw = encoded;
      persistedState = persisted;
      state = persisted;
      pending.length = 0;
    } catch {
      // Keeping the updates in memory is still correct; a later lifecycle
      // flush may persist them when browser storage becomes available again.
    }
  };
  const settle = () => {
    flush();
    announce();
  };
  const scheduleFlush = () => {
    if (timer === undefined) timer = setTimeout(settle, PERSIST_DELAY_MS);
  };
  const record = (change: PendingChange, immediately: boolean) => {
    const next = applyChange(state, change);
    if (next === state) return;
    state = next;
    const existing = pending.findIndex((candidate) => candidate.key === change.key);
    if (existing !== -1) pending.splice(existing, 1);
    pending.push(change);
    if (immediately) {
      flush();
      announce();
    } else {
      // A deferred mark arrives per streamed frame, and every mounted
      // controller subscribes to this store: announcing per frame re-rendered
      // the whole shell per token. The announce coalesces on the same beat the
      // write already does, while `getSnapshot` stays current between beats.
      scheduleFlush();
    }
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== options.storageKey || event.storageArea !== storage) return;
    const incomingRaw = readRaw(storage, options.storageKey);
    if (incomingRaw === persistedRaw) return;
    const incoming = parseState(incomingRaw);
    const superseded = changedKeys(persistedState, incoming);
    if (superseded.size > 0) {
      const retained = pending.filter((change) => !superseded.has(change.key));
      pending.splice(0, pending.length, ...retained);
    }
    let next = incoming;
    for (const change of pending) next = applyChange(next, change);
    const changed = !sameState(state, next);
    persistedRaw = incomingRaw;
    persistedState = incoming;
    state = next;
    if (changed) announce();
  };
  const onVisibility = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flush();
  };
  /**
   * A read that never reached storage is a thread that comes back unread.
   *
   * The debounce exists so a streaming thread does not write on every frame,
   * but it also means up to one window's worth of reads live only in memory.
   * `pagehide` and `beforeunload` are not guaranteed to run when a desktop
   * host tears its renderer down, so the store also settles whenever the
   * window stops being the one in front — the moment after which no further
   * reading can happen anyway.
   */
  const onBlur = () => flush();
  let listening = false;
  const beginListening = () => {
    if (!usesDefaultStorage || storage === undefined || listening) return;
    listening = true;
    globalThis.addEventListener("storage", onStorage);
    globalThis.addEventListener("pagehide", flush);
    globalThis.addEventListener("beforeunload", flush);
    globalThis.addEventListener("blur", onBlur);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
      // The Page Lifecycle API dispatches `freeze` on the document; a window
      // listener never runs for it.
      document.addEventListener("freeze", flush);
    }
  };
  const stopListening = () => {
    if (!listening) return;
    listening = false;
    globalThis.removeEventListener("storage", onStorage);
    globalThis.removeEventListener("pagehide", flush);
    globalThis.removeEventListener("beforeunload", flush);
    globalThis.removeEventListener("blur", onBlur);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("freeze", flush);
    }
  };
  return {
    getSnapshot: () => state.cursors,
    getMarkedUnread: () => state.markedUnread,
    mark: (threadId, sequence) => record({ kind: "mark", key: String(threadId), sequence }, true),
    markDeferred: (threadId, sequence) =>
      record({ kind: "mark", key: String(threadId), sequence }, false),
    // Unlike a stream update, explicitly marking unread promises restart
    // visibility immediately, so it deliberately flushes synchronously.
    unmark: (threadId) => record({ kind: "unmark", key: String(threadId) }, true),
    subscribe: (listener) => {
      listeners.add(listener);
      beginListening();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stopListening();
      };
    },
  };
}
