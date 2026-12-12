import { useSyncExternalStore } from "react";

/**
 * How every banner reaches the person on this device: approvals, questions,
 * due follow-ups, finished turns, failed turns and usage-limit stops alike.
 * It is this device's own preference, never the host's. The Inbox, the badge
 * and the jump are not banners and do not read it.
 */
export type DesktopNotificationMode = "banner" | "sound" | "banner-and-sound" | "off";

/** Octant's two sounds: a turn finished, or a thread needs the person. */
export type AttentionSoundKind = "finished" | "needs-you";

const MODE_KEY = "octant.notifications.desktop-mode.v1";
const IN_APP_KEY = "octant.notifications.in-app.v1";
const MODES: ReadonlyArray<DesktopNotificationMode> = [
  "banner",
  "sound",
  "banner-and-sound",
  "off",
];
const listeners = new Set<() => void>();
/** Choices the browser would not store: they last for this window only. */
let unsavedMode: DesktopNotificationMode | undefined;
let unsavedInApp: boolean | undefined;

// A browser that blocks site data throws on reading `localStorage` itself, so
// the store is looked up inside each `try`, never as a default argument.
function localStore(): Storage | undefined {
  return globalThis.localStorage;
}

function isMode(value: unknown): value is DesktopNotificationMode {
  return MODES.some((mode) => mode === value);
}

/**
 * The desktop app has always shown banners, so it starts at Banner; a browser
 * has shown nothing, so it starts at Off. Nobody hears a change until they
 * choose one.
 */
export function defaultDesktopNotificationMode(desktopApp: boolean): DesktopNotificationMode {
  return desktopApp ? "banner" : "off";
}

export function readDesktopNotificationMode(
  desktopApp: boolean,
  storage?: Pick<Storage, "getItem">,
): DesktopNotificationMode {
  if (unsavedMode !== undefined) return unsavedMode;
  try {
    const stored = (storage ?? localStore())?.getItem(MODE_KEY);
    return isMode(stored) ? stored : defaultDesktopNotificationMode(desktopApp);
  } catch {
    return defaultDesktopNotificationMode(desktopApp);
  }
}

export function writeDesktopNotificationMode(
  mode: DesktopNotificationMode,
  storage?: Pick<Storage, "setItem">,
): void {
  try {
    (storage ?? localStore())?.setItem(MODE_KEY, mode);
    unsavedMode = undefined;
  } catch {
    unsavedMode = mode;
  }
  for (const listener of listeners) listener();
}

/** Whether an event announced while this window is in front shows a notice in it. Off by default. */
export function readInAppNotices(storage?: Pick<Storage, "getItem">): boolean {
  if (unsavedInApp !== undefined) return unsavedInApp;
  try {
    return (storage ?? localStore())?.getItem(IN_APP_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeInAppNotices(on: boolean, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? localStore())?.setItem(IN_APP_KEY, on ? "on" : "off");
    unsavedInApp = undefined;
  } catch {
    unsavedInApp = on;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === MODE_KEY || event.key === IN_APP_KEY) listener();
  };
  globalThis.addEventListener?.("storage", onStorage);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.("storage", onStorage);
  };
}

export function useDesktopNotificationMode(desktopApp: boolean): DesktopNotificationMode {
  return useSyncExternalStore(
    subscribe,
    () => readDesktopNotificationMode(desktopApp),
    () => defaultDesktopNotificationMode(desktopApp),
  );
}

export function useInAppNotices(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => readInAppNotices(),
    () => false,
  );
}

export function modeShowsBanners(mode: DesktopNotificationMode): boolean {
  return mode === "banner" || mode === "banner-and-sound";
}

export function modePlaysSound(mode: DesktopNotificationMode): boolean {
  return mode === "sound" || mode === "banner-and-sound";
}

export interface NotificationDelivery<T> {
  /**
   * Items shown as banners. `silent` asks the banner to play no system sound,
   * because Octant plays its own; absent, a banner keeps its reason's sound.
   */
  readonly banners: ReadonlyArray<{ readonly item: T; readonly silent: boolean }>;
  /** Items shown as a notice inside the window instead of a banner. */
  readonly notices: ReadonlyArray<T>;
  /** Octant's sounds to play, each at most once. */
  readonly sounds: ReadonlyArray<AttentionSoundKind>;
}

/**
 * How one evaluation's announced items reach the person. Window focus does
 * not gate the sound; it gates banners in the main process, and the thread
 * watched in a focused window is never announced. With in-app notices on, an
 * item announced while the window is in front becomes a notice in every mode,
 * Off included, and the sounds still follow the mode.
 */
export function desktopNotificationDelivery<T extends { readonly reason: string }>(
  mode: DesktopNotificationMode,
  announced: ReadonlyArray<T>,
  options: { readonly windowFocused?: boolean; readonly inAppNotices?: boolean } = {},
): NotificationDelivery<T> {
  const noticed = options.windowFocused === true && options.inAppNotices === true;
  const sounds: AttentionSoundKind[] = [];
  if (modePlaysSound(mode)) {
    if (announced.some((item) => item.reason === "turn-finished")) sounds.push("finished");
    if (announced.some((item) => item.reason !== "turn-finished")) sounds.push("needs-you");
  }
  return {
    banners:
      noticed || !modeShowsBanners(mode)
        ? []
        : announced.map((item) => ({ item, silent: mode === "banner-and-sound" })),
    notices: noticed ? announced : [],
    sounds,
  };
}
