import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import type { PushRegistrationBookStorage } from "./pushRegistrationBook";

/**
 * Per-computer display and live-status preferences on the phone:
 * - `liveStatus`: opt-in per computer (off by default). Controls the iOS Live
 *   Activity / Android ongoing notification for that computer.
 * - `threadTitles`: opt-in per computer ("Show thread names", off by default).
 *   Governs notifications, the Live Activity, and the Home/Lock Screen widget
 *   even on computers without host push credentials.
 */
export interface HostLiveStatusPreference {
  readonly hostId: string;
  readonly liveStatus: boolean;
  readonly threadTitles: boolean;
}

export interface LiveStatusPreferencesStore {
  readonly list: () => Promise<ReadonlyArray<HostLiveStatusPreference>>;
  readonly get: (hostId: string) => Promise<HostLiveStatusPreference>;
  readonly set: (
    hostId: string,
    patch: { readonly liveStatus?: boolean; readonly threadTitles?: boolean },
  ) => Promise<HostLiveStatusPreference>;
  readonly remove: (hostId: string) => Promise<void>;
  readonly subscribe: (listener: () => void) => () => void;
}

const PREFS_KEY = "octant.mobile.live-status-preferences.v1";

function isEntry(value: unknown): value is HostLiveStatusPreference {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.hostId === "string" &&
    record.hostId.length > 0 &&
    typeof record.liveStatus === "boolean" &&
    typeof record.threadTitles === "boolean"
  );
}

export function createLiveStatusPreferencesStore(
  storage: PushRegistrationBookStorage,
): LiveStatusPreferencesStore {
  const listeners = new Set<() => void>();
  let writes: Promise<unknown> = Promise.resolve();
  const serialized = <T>(work: () => Promise<T>): Promise<T> => {
    const run = writes.then(work);
    writes = run.catch(() => undefined);
    return run;
  };
  const notify = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Subscriber failure never breaks persistence.
      }
    }
  };
  const readAll = async (): Promise<ReadonlyArray<HostLiveStatusPreference>> => {
    const raw = await storage.getItem(PREFS_KEY);
    if (raw === null || raw.length === 0) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.every(isEntry) ? parsed : [];
    } catch {
      return [];
    }
  };
  const writeAll = async (entries: ReadonlyArray<HostLiveStatusPreference>): Promise<void> => {
    if (entries.length === 0) {
      await storage.deleteItem(PREFS_KEY);
      return;
    }
    await storage.setItem(PREFS_KEY, JSON.stringify(entries));
  };

  return {
    list: () => serialized(readAll),
    get: (hostId) =>
      serialized(async () => {
        const found = (await readAll()).find((entry) => entry.hostId === hostId);
        return found ?? { hostId, liveStatus: false, threadTitles: false };
      }),
    set: (hostId, patch) =>
      serialized(async () => {
        const all = await readAll();
        const existing = all.find((entry) => entry.hostId === hostId);
        const next: HostLiveStatusPreference = {
          hostId,
          liveStatus: patch.liveStatus ?? existing?.liveStatus ?? false,
          threadTitles: patch.threadTitles ?? existing?.threadTitles ?? false,
        };
        const others = all.filter((entry) => entry.hostId !== hostId);
        const updated = !next.liveStatus && !next.threadTitles ? others : [...others, next];
        await writeAll(updated);
        notify();
        return next;
      }),
    remove: (hostId) =>
      serialized(async () => {
        const all = await readAll();
        const remaining = all.filter((entry) => entry.hostId !== hostId);
        if (remaining.length !== all.length) {
          await writeAll(remaining);
          notify();
        }
      }),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

let sharedStore: LiveStatusPreferencesStore | undefined;

export function mobileLiveStatusPreferences(): LiveStatusPreferencesStore {
  sharedStore ??= createLiveStatusPreferencesStore(createExpoSecureStringStorage());
  return sharedStore;
}
