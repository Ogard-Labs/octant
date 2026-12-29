import { useSyncExternalStore } from "react";

/**
 * How many lines of output a terminal keeps above the screen when the person
 * has not chosen. About what the terminal Octant follows keeps by size (10 MB)
 * at ordinary widths; the engine's own default of 1,000 lost a build log's
 * start before it finished.
 */
export const DEFAULT_TERMINAL_SCROLLBACK_LINES = 10_000;
export const MIN_TERMINAL_SCROLLBACK_LINES = 1_000;
export const MAX_TERMINAL_SCROLLBACK_LINES = 100_000;

export interface TerminalPreferences {
  /** Lines each terminal keeps, and how many a reattaching window is replayed. */
  readonly scrollbackLines: number;
  /** Ask before stopping, closing or restarting a terminal while a program runs in it. */
  readonly confirmStopWhileBusy: boolean;
}

export const DEFAULT_TERMINAL_PREFERENCES: TerminalPreferences = {
  scrollbackLines: DEFAULT_TERMINAL_SCROLLBACK_LINES,
  confirmStopWhileBusy: true,
};

export const TERMINAL_PREFERENCES_STORAGE_KEY = "octant.terminal-preferences.v1";

/**
 * A preference about this client's own terminals, kept with this client like
 * its keybindings: scrollback costs this window's memory, and the question
 * before a stop is about the person at this keyboard. Nothing here reaches
 * the host's authority or its journal.
 */
export interface TerminalPreferenceStore {
  readonly getSnapshot: () => TerminalPreferences;
  readonly write: (next: Partial<TerminalPreferences>) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/** Reading `localStorage` itself throws where site data is blocked. */
function defaultStorage(): Pick<Storage, "getItem" | "setItem"> | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function clampScrollbackLines(lines: number): number {
  if (!Number.isFinite(lines)) return DEFAULT_TERMINAL_SCROLLBACK_LINES;
  return Math.round(
    Math.min(MAX_TERMINAL_SCROLLBACK_LINES, Math.max(MIN_TERMINAL_SCROLLBACK_LINES, lines)),
  );
}

/** A saved document that cannot be read leaves every preference on its default. */
export function readTerminalPreferences(document: string | null): TerminalPreferences {
  if (document === null || document.trim() === "") return DEFAULT_TERMINAL_PREFERENCES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(document);
  } catch {
    return DEFAULT_TERMINAL_PREFERENCES;
  }
  if (typeof parsed !== "object" || parsed === null) return DEFAULT_TERMINAL_PREFERENCES;
  const record = parsed as Readonly<Record<string, unknown>>;
  return {
    scrollbackLines:
      typeof record.scrollbackLines === "number"
        ? clampScrollbackLines(record.scrollbackLines)
        : DEFAULT_TERMINAL_SCROLLBACK_LINES,
    confirmStopWhileBusy:
      typeof record.confirmStopWhileBusy === "boolean" ? record.confirmStopWhileBusy : true,
  };
}

export function createTerminalPreferenceStore(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined = defaultStorage(),
): TerminalPreferenceStore {
  const listeners = new Set<() => void>();
  let current: TerminalPreferences | undefined;
  const read = (): TerminalPreferences => {
    if (current !== undefined) return current;
    let document: string | null = null;
    try {
      document = storage?.getItem(TERMINAL_PREFERENCES_STORAGE_KEY) ?? null;
    } catch {
      document = null;
    }
    current = readTerminalPreferences(document);
    return current;
  };
  return {
    getSnapshot: read,
    write: (next) => {
      const merged = { ...read(), ...next };
      current = { ...merged, scrollbackLines: clampScrollbackLines(merged.scrollbackLines) };
      try {
        storage?.setItem(TERMINAL_PREFERENCES_STORAGE_KEY, JSON.stringify(current));
      } catch {
        // Best effort: the choice still holds for this sitting.
      }
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const defaultStore = createTerminalPreferenceStore();

/**
 * Whether this client asks before stopping a busy terminal, read when the
 * question would be asked. The question's own module reads it from here, so
 * the question stays out of the first load until a close needs it.
 */
export function asksBeforeStoppingBusy(): boolean {
  return defaultStore.getSnapshot().confirmStopWhileBusy;
}

export function useTerminalPreferences(
  store: TerminalPreferenceStore = defaultStore,
): readonly [TerminalPreferences, (next: Partial<TerminalPreferences>) => void] {
  const preferences = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return [preferences, store.write];
}
