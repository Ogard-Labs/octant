import type { MobilePushStatusResult } from "@octant/client-runtime";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";
import type { PushRegistrationBookStorage } from "./pushRegistrationBook";

/**
 * Per-computer display and live-status preferences on the phone:
 * - `liveStatus`: the person's own choice for the iOS Live Activity / Android
 *   ongoing notification of that computer. Absent until they make one; live
 *   status is then on wherever something can show it (`liveStatusByDefault`).
 * - `offWithNotifications`: set beside an off that Turn off for this computer
 *   stored along with the alerts, so Turn on for this computer gives back
 *   only that off. An off chosen with the switch never carries it.
 * - `threadTitles`: opt-in per computer ("Show thread names", off by default).
 *   Governs notifications, the Live Activity, and the Home/Lock Screen widget
 *   even on computers without host push credentials.
 */
export interface HostLiveStatusPreference {
  readonly hostId: string;
  readonly liveStatus?: boolean;
  readonly offWithNotifications?: true;
  readonly threadTitles: boolean;
}

/**
 * Whether this phone follows a computer's live status: the person's choice
 * when they made one, otherwise the default. Undefined while there is no
 * choice and the computer has not answered yet.
 */
export function followsLiveStatus(
  preference: Pick<HostLiveStatusPreference, "liveStatus"> | undefined,
  byDefault: boolean | undefined,
): boolean | undefined {
  return preference?.liveStatus ?? byDefault;
}

/**
 * Live status with no choice made. An iPhone that shows Live Activities draws
 * the card itself while Octant is open, so it follows a computer that cannot
 * send too. Android's ongoing notification waits for one that can.
 */
export function liveStatusByDefault(
  permission: Pick<
    MobileNotificationPermissionPort,
    "available" | "liveStatusSupported" | "platform"
  >,
  canSend: boolean | undefined,
): boolean | undefined {
  if (!permission.available) return false;
  if (canSend === undefined) return undefined;
  return canSend || (permission.platform === "ios" && permission.liveStatusSupported === true);
}

/**
 * Whether a computer can send live status to this platform, from its answer
 * about phone notifications. Undefined when it could not be reached, which
 * says nothing either way.
 */
export function hostSendsLiveStatus(
  status: MobilePushStatusResult,
  platform: "ios" | "android",
): boolean | undefined {
  if (status.status === "unavailable") return undefined;
  if (status.status !== "ready") return false;
  if (status.push.status !== "available") {
    // A notification service that did not answer may the next time.
    return status.push.reason === "service-unreachable" ? undefined : false;
  }
  // A computer that sends this phone alerts may still follow no live status for it.
  if (status.push.liveStatus === false) return false;
  return status.push.platforms?.[platform] !== false;
}

export interface LiveStatusPreferencesStore {
  readonly list: () => Promise<ReadonlyArray<HostLiveStatusPreference>>;
  readonly get: (hostId: string) => Promise<HostLiveStatusPreference>;
  /**
   * A `liveStatus` of null takes the person's choice back, so the default
   * applies again. A patch that sets `liveStatus` and not
   * `offWithNotifications` makes the result the person's own choice.
   */
  readonly set: (
    hostId: string,
    patch: {
      readonly liveStatus?: boolean | null;
      readonly offWithNotifications?: boolean;
      readonly threadTitles?: boolean;
    },
  ) => Promise<HostLiveStatusPreference>;
  readonly remove: (hostId: string) => Promise<void>;
  readonly subscribe: (listener: () => void) => () => void;
}

const PREFS_KEY = "octant.mobile.live-status-preferences.v2";
/**
 * The list from before live status had a default. It always held a boolean,
 * and an entry with both flags off was deleted, so its `false` never told a
 * choice to turn live status off from never having touched it. Only its
 * `true` is carried over as a choice.
 */
const EARLIER_PREFS_KEY = "octant.mobile.live-status-preferences.v1";

function isEntry(value: unknown): value is HostLiveStatusPreference {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.hostId === "string" &&
    record.hostId.length > 0 &&
    (record.liveStatus === undefined || typeof record.liveStatus === "boolean") &&
    (record.offWithNotifications === undefined || record.offWithNotifications === true) &&
    typeof record.threadTitles === "boolean"
  );
}

function entryOf(
  hostId: string,
  liveStatus: boolean | undefined,
  threadTitles: boolean,
  offWithNotifications = false,
): HostLiveStatusPreference {
  return {
    hostId,
    ...(liveStatus === undefined ? {} : { liveStatus }),
    // The mark only ever stands beside an off.
    ...(offWithNotifications && liveStatus === false ? { offWithNotifications: true } : {}),
    threadTitles,
  };
}

/** Whether an entry says anything worth keeping. */
function saysSomething(entry: HostLiveStatusPreference): boolean {
  return entry.liveStatus !== undefined || entry.threadTitles;
}

function sameEntry(first: HostLiveStatusPreference, second: HostLiveStatusPreference): boolean {
  return (
    first.liveStatus === second.liveStatus &&
    first.offWithNotifications === second.offWithNotifications &&
    first.threadTitles === second.threadTitles
  );
}

function parseEntries(raw: string | null): ReadonlyArray<HostLiveStatusPreference> | undefined {
  if (raw === null || raw.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every(isEntry) ? parsed : [];
  } catch {
    return [];
  }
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
    const current = parseEntries(await storage.getItem(PREFS_KEY));
    if (current !== undefined) return current;
    const earlier = parseEntries(await storage.getItem(EARLIER_PREFS_KEY)) ?? [];
    return earlier.flatMap((entry) =>
      entry.liveStatus === true || entry.threadTitles
        ? [entryOf(entry.hostId, entry.liveStatus === true ? true : undefined, entry.threadTitles)]
        : [],
    );
  };
  // The first write also retires the earlier list, so it is read at most until then.
  const writeAll = async (entries: ReadonlyArray<HostLiveStatusPreference>): Promise<void> => {
    if (entries.length === 0) await storage.deleteItem(PREFS_KEY);
    else await storage.setItem(PREFS_KEY, JSON.stringify(entries));
    await storage.deleteItem(EARLIER_PREFS_KEY);
  };

  return {
    list: () => serialized(readAll),
    get: (hostId) =>
      serialized(async () => {
        const found = (await readAll()).find((entry) => entry.hostId === hostId);
        return found ?? { hostId, threadTitles: false };
      }),
    set: (hostId, patch) =>
      serialized(async () => {
        const all = await readAll();
        const existing = all.find((entry) => entry.hostId === hostId);
        const next = entryOf(
          hostId,
          patch.liveStatus === undefined ? existing?.liveStatus : (patch.liveStatus ?? undefined),
          patch.threadTitles ?? existing?.threadTitles ?? false,
          patch.offWithNotifications ??
            (patch.liveStatus === undefined && existing?.offWithNotifications === true),
        );
        // A write that changes nothing is not made, so nothing hears of it.
        if (
          existing === undefined
            ? !saysSomething(next)
            : saysSomething(next) && sameEntry(existing, next)
        ) {
          return next;
        }
        const others = all.filter((entry) => entry.hostId !== hostId);
        // An entry that says nothing is not kept.
        const updated = saysSomething(next) ? [...others, next] : others;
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
