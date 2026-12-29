import { readThreadPreference } from "./threadPreferenceMigration";
import type { ReadCursorSync } from "./threadReadSync";

/**
 * Per-thread record of activity the user has seen. Every binding shares the
 * same rules for unread activity.
 *
 * Journal positions are each host's own, so the record is kept per host. A host
 * also has a baseline, where its threads stood when this client first saw it:
 * everything at or below it is read. A thread then needs an entry only when it
 * was read past the baseline, so a thread that falls out of the capped set
 * reads as it did instead of coming back unread.
 */
export interface ReadCursorStore<ThreadId> {
  readonly getSnapshot: () => ReadonlyMap<string, number>;
  readonly getMarkedUnread: () => ReadonlySet<string>;
  readonly getBaseline: () => number;
  /** Takes the baseline from a complete list read, once, when the host has none. */
  readonly seedBaseline: (sequence: number) => void;
  readonly isUnread: (threadId: ThreadId, lastSequence: number) => boolean;
  readonly mark: (threadId: ThreadId, sequence: number) => void;
  readonly markDeferred: (threadId: ThreadId, sequence: number) => void;
  readonly unmark: (threadId: ThreadId) => void;
  /**
   * The host's rows report the thread marked unread, by this person on any
   * device. The next read of it here posts, so opening the thread clears that
   * mark even when this window's cursor already covers it.
   */
  readonly hostMarkedUnread: (threadId: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/** How far a thread has been read: its own cursor, or the baseline when that is further. */
export function readThrough(
  baseline: number,
  cursors: ReadonlyMap<string, number>,
  threadId: string,
): number {
  return Math.max(baseline, cursors.get(threadId) ?? 0);
}

const MAX_TRACKED_THREADS = 5_000;
const PERSIST_DELAY_MS = 250;
const DEFAULT_HOST_ID = "local";
// A thread id never starts with a NUL, so the baseline change cannot be
// mistaken for a thread's by the cross-window merge.
const BASELINE_KEY = "\u0000baseline";

interface CursorState {
  /** Where the host stood when first seen. Zero until known, which reads nothing as read. */
  readonly baseline: number;
  readonly seeded: boolean;
  readonly cursors: Map<string, number>;
  readonly markedUnread: Set<string>;
  readonly order: string[];
}

/** One host's state, and the other hosts' entries exactly as stored. */
interface StoredRecord {
  readonly state: CursorState;
  readonly otherHosts: Readonly<Record<string, unknown>>;
}

type PendingChange =
  | { readonly kind: "mark"; readonly key: string; readonly sequence: number }
  | { readonly kind: "unmark"; readonly key: string }
  | { readonly kind: "seed"; readonly key: typeof BASELINE_KEY; readonly sequence: number };

type Storing = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;

function emptyState(): CursorState {
  return { baseline: 0, seeded: false, cursors: new Map(), markedUnread: new Set(), order: [] };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRaw(storage: Pick<Storage, "getItem"> | undefined, storageKey: string): string | null {
  if (storage === undefined) return null;
  try {
    return readThreadPreference(storage, storageKey);
  } catch {
    return null;
  }
}

function parseHost(parsed: Readonly<Record<string, unknown>>): CursorState {
  const cursors = new Map<string, number>();
  if (isRecord(parsed.read)) {
    for (const [threadId, sequence] of Object.entries(parsed.read)) {
      if (typeof sequence === "number" && Number.isFinite(sequence))
        cursors.set(threadId, sequence);
    }
  }
  const markedUnread = new Set<string>();
  if (Array.isArray(parsed.markedUnread)) {
    for (const entry of parsed.markedUnread) if (typeof entry === "string") markedUnread.add(entry);
  }
  for (const key of markedUnread) cursors.delete(key);
  const order = Array.isArray(parsed.order)
    ? parsed.order.filter((entry): entry is string => typeof entry === "string")
    : [...cursors.keys(), ...markedUnread];
  const baseline =
    typeof parsed.baseline === "number" && Number.isFinite(parsed.baseline) ? parsed.baseline : 0;
  return limitState({
    baseline,
    seeded: typeof parsed.baseline === "number",
    cursors,
    markedUnread,
    order,
  });
}

function parseRecord(raw: string | null, hostId: string): StoredRecord {
  const empty = { state: emptyState(), otherHosts: {} };
  if (raw === null) return empty;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !isRecord(parsed.hosts)) return empty;
    const { [hostId]: own, ...otherHosts } = parsed.hosts;
    return { state: isRecord(own) ? parseHost(own) : emptyState(), otherHosts };
  } catch {
    return empty;
  }
}

/**
 * What the earlier build kept: one unscoped record of cursors. Its smallest
 * retained cursor becomes the baseline. A thread it dropped read as unread
 * (cursor zero), and still does above that baseline; below it the thread was
 * read before anything the record kept, so it now reads as read.
 */
function parseLegacy(raw: string | null): CursorState {
  if (raw === null) return emptyState();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return emptyState();
    const state = parseHost({ ...parsed, read: parsed.cursors });
    if (state.cursors.size === 0) return state;
    const baseline = Math.min(...state.cursors.values());
    return limitState({ ...state, baseline, seeded: true });
  } catch {
    return emptyState();
  }
}

function limitState(state: CursorState): CursorState {
  // An entry at or below the baseline says nothing the baseline does not.
  const cursors = new Map([...state.cursors].filter(([, sequence]) => sequence > state.baseline));
  const keys = new Set([...cursors.keys(), ...state.markedUnread]);
  const order = state.order.filter((key) => keys.has(key));
  const ordered = new Set(order);
  for (const key of keys) if (!ordered.has(key)) order.push(key);
  // The cap bounds what has been read. A thread the person marked unread is
  // never dropped, or it would quietly read as read.
  const readInOrder = order.filter((key) => cursors.has(key));
  const retained = new Set(readInOrder.slice(-MAX_TRACKED_THREADS));
  return {
    baseline: state.baseline,
    seeded: state.seeded,
    cursors: new Map([...cursors].filter(([key]) => retained.has(key))),
    markedUnread: state.markedUnread,
    order: order.filter((key) => state.markedUnread.has(key) || retained.has(key)),
  };
}

function touch(order: ReadonlyArray<string>, key: string): string[] {
  return [...order.filter((candidate) => candidate !== key), key];
}

function applyChange(state: CursorState, change: PendingChange): CursorState {
  if (change.kind === "seed") {
    if (state.seeded) return state;
    return limitState({ ...state, baseline: change.sequence, seeded: true });
  }
  const cursors = new Map(state.cursors);
  const markedUnread = new Set(state.markedUnread);
  const readThroughNow = Math.max(state.baseline, cursors.get(change.key) ?? 0);
  if (change.kind === "mark") {
    if (change.sequence <= readThroughNow && !markedUnread.has(change.key)) return state;
    if (change.sequence > readThroughNow) cursors.set(change.key, change.sequence);
    markedUnread.delete(change.key);
  } else {
    cursors.delete(change.key);
    markedUnread.add(change.key);
  }
  const next = { ...state, cursors, markedUnread, order: touch(state.order, change.key) };
  // The common change stays under the cap, so skip the full pass over every thread.
  return cursors.size > MAX_TRACKED_THREADS ? limitState(next) : next;
}

function sameState(first: CursorState, second: CursorState): boolean {
  if (
    first.baseline !== second.baseline ||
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

function encode(record: StoredRecord, hostId: string): string {
  const { state } = record;
  return JSON.stringify({
    version: 3,
    hosts: {
      ...record.otherHosts,
      [hostId]: {
        ...(state.seeded ? { baseline: state.baseline } : {}),
        read: Object.fromEntries(state.cursors),
        markedUnread: [...state.markedUnread],
        order: state.order,
      },
    },
  });
}

export function createReadCursorStore<ThreadId>(options: {
  readonly storageKey: string;
  /** The earlier, unscoped record this one replaces; read once, then removed. */
  readonly legacyStorageKey?: string;
  /** The host whose journal positions the cursors count. */
  readonly hostId?: string;
  readonly storage?: Storing | undefined;
  /**
   * Where this window's reads go so the host can keep them for its person. The
   * local record is kept either way: it is the whole answer for a host that
   * shares no read state.
   */
  readonly sync?: ReadCursorSync | undefined;
}): ReadCursorStore<ThreadId> {
  const hostId = options.hostId ?? DEFAULT_HOST_ID;
  const usesDefaultStorage = !("storage" in options);
  const storage: Storing | undefined = (() => {
    if ("storage" in options) return options.storage;
    try {
      return globalThis.localStorage;
    } catch {
      return undefined;
    }
  })();
  let persistedRaw = readRaw(storage, options.storageKey);
  let persistedRecord: StoredRecord = parseRecord(persistedRaw, hostId);
  if (persistedRaw === null && options.legacyStorageKey !== undefined) {
    const legacyRaw = readRaw(storage, options.legacyStorageKey);
    if (legacyRaw !== null) {
      persistedRecord = { state: parseLegacy(legacyRaw), otherHosts: {} };
      try {
        const encoded = encode(persistedRecord, hostId);
        storage?.setItem(options.storageKey, encoded);
        persistedRaw = encoded;
        storage?.removeItem?.(options.legacyStorageKey);
      } catch {
        // The record stays in memory, and the next launch migrates it again.
      }
    }
  }
  let state = persistedRecord.state;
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
      const latestRaw = readThreadPreference(storage, options.storageKey);
      const latest = latestRaw === persistedRaw ? persistedRecord : parseRecord(latestRaw, hostId);
      let persisted = latest.state;
      for (const change of pending) persisted = applyChange(persisted, change);
      const record = { state: persisted, otherHosts: latest.otherHosts };
      const encoded = encode(record, hostId);
      storage.setItem(options.storageKey, encoded);
      persistedRaw = encoded;
      persistedRecord = record;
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
  // A Code coordinator's project-report cursor stays on this device.
  const synced = (key: string): boolean => !key.startsWith("project-reports:");
  // Threads this window has already told the host about. The first read of one
  // posts even when the local cursor already covers it, because a Mark unread
  // another window put on the host is cleared only by a post; later streamed
  // frames post only when the cursor moves.
  const announcedToHost = new Set<string>();
  const record = (change: PendingChange, immediately: boolean): boolean => {
    const next = applyChange(state, change);
    if (next === state) return false;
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
    return true;
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== options.storageKey || event.storageArea !== storage) return;
    const incomingRaw = readRaw(storage, options.storageKey);
    if (incomingRaw === persistedRaw) return;
    const incomingRecord = parseRecord(incomingRaw, hostId);
    const incoming = incomingRecord.state;
    const superseded = changedKeys(persistedRecord.state, incoming);
    if (superseded.size > 0) {
      const retained = pending.filter((change) => !superseded.has(change.key));
      pending.splice(0, pending.length, ...retained);
    }
    let next = incoming;
    for (const change of pending) next = applyChange(next, change);
    const changed = !sameState(state, next);
    persistedRaw = incomingRaw;
    persistedRecord = incomingRecord;
    state = next;
    if (changed) announce();
  };
  // The window is about to stop being the one reading, so what it still holds
  // for the host goes out with what it holds for itself.
  const settleAll = () => {
    flush();
    options.sync?.flush();
  };
  const onVisibility = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") settleAll();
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
  const onBlur = () => settleAll();
  let listening = false;
  const beginListening = () => {
    if (!usesDefaultStorage || storage === undefined || listening) return;
    listening = true;
    globalThis.addEventListener("storage", onStorage);
    globalThis.addEventListener("pagehide", settleAll);
    globalThis.addEventListener("beforeunload", settleAll);
    globalThis.addEventListener("blur", onBlur);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
      // The Page Lifecycle API dispatches `freeze` on the document; a window
      // listener never runs for it.
      document.addEventListener("freeze", settleAll);
    }
  };
  const stopListening = () => {
    if (!listening) return;
    listening = false;
    globalThis.removeEventListener("storage", onStorage);
    globalThis.removeEventListener("pagehide", settleAll);
    globalThis.removeEventListener("beforeunload", settleAll);
    globalThis.removeEventListener("blur", onBlur);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("freeze", settleAll);
    }
  };
  return {
    getSnapshot: () => state.cursors,
    getMarkedUnread: () => state.markedUnread,
    getBaseline: () => state.baseline,
    seedBaseline: (sequence) => record({ kind: "seed", key: BASELINE_KEY, sequence }, true),
    isUnread: (threadId, lastSequence) =>
      state.markedUnread.has(String(threadId)) ||
      lastSequence > readThrough(state.baseline, state.cursors, String(threadId)),
    mark: (threadId, sequence) => {
      const key = String(threadId);
      const moved = record({ kind: "mark", key, sequence }, true);
      // Opening a thread posts its read even when this window already had it,
      // so a Mark unread another window put on the host is cleared.
      if (synced(key)) {
        const clearingHostMark = options.sync !== undefined && !announcedToHost.has(key);
        announcedToHost.add(key);
        options.sync?.moved(key, sequence);
        if (!moved && clearingHostMark) {
          state = { ...state, cursors: new Map(state.cursors) };
          announce();
        }
      }
    },
    markDeferred: (threadId, sequence) => {
      const key = String(threadId);
      const moved = record({ kind: "mark", key, sequence }, false);
      if ((moved || !announcedToHost.has(key)) && synced(key)) {
        const clearingHostMark = options.sync !== undefined && !announcedToHost.has(key);
        announcedToHost.add(key);
        options.sync?.moved(key, sequence);
        if (!moved && clearingHostMark) {
          state = { ...state, cursors: new Map(state.cursors) };
          scheduleFlush();
        }
      }
    },
    // Unlike a stream update, explicitly marking unread promises restart
    // visibility immediately, so it deliberately flushes synchronously.
    unmark: (threadId) => {
      const key = String(threadId);
      record({ kind: "unmark", key }, true);
      announcedToHost.delete(key);
      if (synced(key)) options.sync?.markedUnread(key);
    },
    hostMarkedUnread: (threadId) => {
      announcedToHost.delete(threadId);
    },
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
