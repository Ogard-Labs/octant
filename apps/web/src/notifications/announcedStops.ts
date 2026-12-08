import type { ThreadAnnouncement } from "./threadAttention";

const STORAGE_KEY = "octant.notifications.announced-stops.v1";
/** Oldest threads fall off first; the record never grows without bound. */
const MAX_THREADS = 500;

type AnnouncedStore = Pick<Storage, "getItem" | "setItem">;

function stopKey(item: ThreadAnnouncement & { readonly turnId: string }): string {
  return `${item.reason}:${item.turnId}`;
}

function readAnnounced(storage: AnnouncedStore): ReadonlyMap<string, string> {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return new Map();
  const parsed: unknown = JSON.parse(raw);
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

function namesTurn(
  item: ThreadAnnouncement,
): item is ThreadAnnouncement & { readonly turnId: string } {
  return "turnId" in item && typeof item.turnId === "string";
}

/**
 * Drops a stop this client already announced for the same turn, and records
 * the rest, in this device's local storage. A Work thread has no read state,
 * so without this a standing failure would be announced on every window load.
 * Only the newest stop per thread is kept. A stop the host names no turn for,
 * and every signal, passes through unchanged. Best-effort: when storage
 * refuses, every item passes and each window announces once, as before.
 */
export function announceStopsOncePerClient(
  announce: ReadonlyArray<ThreadAnnouncement>,
  storage: AnnouncedStore | undefined = globalThis.localStorage,
): ReadonlyArray<ThreadAnnouncement> {
  if (storage === undefined || !announce.some(namesTurn)) return announce;
  let announced: ReadonlyMap<string, string>;
  try {
    announced = readAnnounced(storage);
  } catch {
    return announce;
  }
  const kept = announce.filter(
    (item) => !namesTurn(item) || announced.get(item.threadId) !== stopKey(item),
  );
  const fresh = kept.filter(namesTurn);
  if (fresh.length === 0) return kept;
  const next = new Map(announced);
  for (const item of fresh) {
    next.delete(item.threadId);
    next.set(item.threadId, stopKey(item));
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify([...next].slice(-MAX_THREADS)));
  } catch {
    // Remembering is a convenience; this window still announces once.
  }
  return kept;
}
