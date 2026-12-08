import type { ThreadAnnouncement, ThreadStopSignal } from "./threadAttention";

const STORAGE_KEY = "octant.notifications.announced-stops.v1";
/** Oldest threads fall off first; the record never grows without bound. */
const MAX_THREADS = 500;

type AnnouncedStore = Pick<Storage, "getItem" | "setItem">;
type NamedStop = ThreadStopSignal & { readonly turnId: string };

function stopKey(stop: NamedStop): string {
  return `${stop.reason}:${stop.turnId}`;
}

function namesTurn(item: ThreadAnnouncement): item is NamedStop {
  return "turnId" in item && typeof item.turnId === "string";
}

/** A record that does not parse reads as empty, so the next write replaces it. */
function readAnnounced(store: AnnouncedStore): ReadonlyMap<string, string> {
  const raw = store.getItem(STORAGE_KEY);
  if (raw === null) return new Map();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return new Map();
  }
  if (!Array.isArray(parsed)) return new Map();
  const entries: Array<readonly [string, string]> = [];
  for (const entry of parsed) {
    if (
      Array.isArray(entry) &&
      entry.length === 2 &&
      typeof entry[0] === "string" &&
      typeof entry[1] === "string"
    ) {
      entries.push([entry[0], entry[1]]);
    }
  }
  return new Map(entries);
}

export interface AnnouncedStopsOptions {
  /**
   * Stops on the thread the person is watching in a focused window. They are
   * never announced, but the person saw them, so they are remembered too.
   */
  readonly watched?: ReadonlyArray<ThreadStopSignal>;
  /** Defaults to this device's local storage. */
  readonly storage?: AnnouncedStore;
}

/**
 * Drops a stop this client already announced, or saw watched, for the same
 * turn, and records the rest in this device's local storage. A Work thread
 * has no read state, so without this a standing failure would be announced
 * on every window load. Only the newest stop per thread is kept. A stop the
 * host names no turn for, and every signal, passes through unchanged.
 * Best-effort: when storage refuses, every item passes and each window
 * announces once, as before.
 */
export function announceStopsOncePerClient(
  announce: ReadonlyArray<ThreadAnnouncement>,
  options: AnnouncedStopsOptions = {},
): ReadonlyArray<ThreadAnnouncement> {
  const watched = (options.watched ?? []).filter(namesTurn);
  if (watched.length === 0 && !announce.some(namesTurn)) return announce;
  // A browser that blocks site data throws on reading `localStorage` itself,
  // so it is looked up inside the `try`, never as a default argument.
  let store: AnnouncedStore | undefined;
  let announced: ReadonlyMap<string, string>;
  try {
    store = options.storage ?? globalThis.localStorage;
    if (store === undefined) return announce;
    announced = readAnnounced(store);
  } catch {
    return announce;
  }
  const kept = announce.filter(
    (item) => !namesTurn(item) || announced.get(item.threadId) !== stopKey(item),
  );
  const fresh = [...watched, ...kept.filter(namesTurn)].filter(
    (stop) => announced.get(stop.threadId) !== stopKey(stop),
  );
  if (fresh.length === 0) return kept;
  const next = new Map(announced);
  for (const stop of fresh) {
    next.delete(stop.threadId);
    next.set(stop.threadId, stopKey(stop));
  }
  try {
    store.setItem(STORAGE_KEY, JSON.stringify([...next].slice(-MAX_THREADS)));
  } catch {
    // Remembering is a convenience; this window still announces once.
  }
  return kept;
}
