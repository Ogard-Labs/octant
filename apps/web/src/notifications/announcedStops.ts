import { inboxThreadKey, type ThreadAnnouncement, type ThreadStopSignal } from "./threadAttention";

const STORAGE_KEY = "octant.notifications.announced-stops.v1";
/** Oldest threads fall off first; the record never grows without bound. */
const MAX_THREADS = 500;

type AnnouncedStore = Pick<Storage, "getItem" | "setItem">;
type NamedStop = ThreadStopSignal & { readonly stopId: string };

function stopKey(stop: NamedStop): string {
  return `${stop.reason}:${stop.stopId}`;
}

function namesStop(item: ThreadAnnouncement): item is NamedStop {
  return "stopId" in item && typeof item.stopId === "string";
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
 * Drops a stop this client already announced, or showed on the thread the
 * person was watching, and records the rest in this device's local storage.
 * A folder thread has no read state, and a Chat or Code stop stays unread until
 * the thread is opened, so without this a standing stop would be announced on
 * every window load. Only the newest stop per thread is kept. A stop the
 * host does not name, and every signal, passes through unchanged.
 * Best-effort: when storage refuses, every item passes and each window
 * announces once, as before.
 */
export function announceStopsOncePerClient(
  announce: ReadonlyArray<ThreadAnnouncement>,
  options: AnnouncedStopsOptions = {},
): ReadonlyArray<ThreadAnnouncement> {
  const watched = (options.watched ?? []).filter(namesStop);
  if (watched.length === 0 && !announce.some(namesStop)) return announce;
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
  // Earlier clients recorded the bare id. Honor their last stop until
  // a newer one arrives, then retain each mode independently.
  const seen = (stop: NamedStop) =>
    (announced.get(inboxThreadKey(stop)) ?? announced.get(stop.threadId)) === stopKey(stop);
  const kept = announce.filter((item) => !namesStop(item) || !seen(item));
  const fresh = [...watched, ...kept.filter(namesStop)].filter((stop) => !seen(stop));
  if (fresh.length === 0) return kept;
  const next = new Map(announced);
  for (const stop of fresh) {
    next.delete(stop.threadId);
    const key = inboxThreadKey(stop);
    next.delete(key);
    next.set(key, stopKey(stop));
  }
  try {
    store.setItem(STORAGE_KEY, JSON.stringify([...next].slice(-MAX_THREADS)));
  } catch {
    // Remembering is a convenience; this window still announces once.
  }
  return kept;
}
