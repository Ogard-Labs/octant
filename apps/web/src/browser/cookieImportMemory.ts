import type {
  CookieImportBrowserId,
  StoredBrowserProfile,
} from "@octant/contracts/browser-profiles";
import { browserProfileKey } from "@octant/domain";
import { useSyncExternalStore } from "react";

/**
 * The last import into each Octant profile, kept in the desktop app's own
 * storage on this Mac so the next import starts from the same browser and
 * profile, and an import of a whole browser profile can be repeated in one
 * press. Remembering is a convenience: nothing is imported because of it.
 */
const STORAGE_KEY = "octant:browser-cookie-import";

/**
 * Where an Octant profile's cookies were last imported from: a browser on this
 * Mac and one of its profiles, by the names that browser shows, and whether
 * the import took the whole of it. It holds no cookie, and never the website a
 * one-site import named.
 */
export interface RememberedCookieImport {
  readonly browser: CookieImportBrowserId;
  readonly browserLabel: string;
  readonly sourceProfile: string;
  readonly sourceProfileLabel: string;
  readonly whole: boolean;
}

/**
 * Every browser the host imports from. What storage holds is checked against
 * this list rather than the contract's schema, so this module, which loads
 * with the Browser's toolbar, brings no schema with it; the type keeps the
 * list the same as the contract's.
 */
const IMPORTABLE_BROWSERS: Readonly<Record<CookieImportBrowserId, true>> = {
  safari: true,
  chrome: true,
  chromium: true,
  brave: true,
  edge: true,
  vivaldi: true,
  arc: true,
  opera: true,
  dia: true,
  firefox: true,
  zen: true,
  librewolf: true,
};

/** Whether storage holds a source as this module wrote it, for a browser the host still imports from. */
function isRemembered(value: unknown): value is RememberedCookieImport {
  return (
    typeof value === "object" &&
    value !== null &&
    "browser" in value &&
    typeof value.browser === "string" &&
    Object.hasOwn(IMPORTABLE_BROWSERS, value.browser) &&
    "browserLabel" in value &&
    typeof value.browserLabel === "string" &&
    value.browserLabel.length <= 64 &&
    "sourceProfile" in value &&
    typeof value.sourceProfile === "string" &&
    value.sourceProfile.length > 0 &&
    value.sourceProfile.length <= 128 &&
    "sourceProfileLabel" in value &&
    typeof value.sourceProfileLabel === "string" &&
    value.sourceProfileLabel.length <= 256 &&
    "whole" in value &&
    typeof value.whole === "boolean"
  );
}

/** What is remembered for each Octant profile, by `browserProfileKey`. */
export type CookieImportMemory = ReadonlyMap<string, RememberedCookieImport>;

const NOTHING: CookieImportMemory = new Map();
/** What storage held when it was last read, and what that said. */
let read: { readonly stored: string; readonly memory: CookieImportMemory } | undefined;
const listeners = new Set<() => void>();

function parse(stored: string): CookieImportMemory {
  const remembered = new Map<string, RememberedCookieImport>();
  try {
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== "object" || parsed === null) return remembered;
    for (const [key, value] of Object.entries(parsed)) {
      if (!isRemembered(value)) continue;
      // Only what this module writes is kept: anything else beside it is dropped.
      const { browser, browserLabel, sourceProfile, sourceProfileLabel, whole } = value;
      remembered.set(key, { browser, browserLabel, sourceProfile, sourceProfileLabel, whole });
    }
  } catch {
    // Something else is kept under the key: nothing is remembered.
  }
  return remembered;
}

/**
 * What storage says now. Storage is the one copy: every window of the app
 * reads the same one, so none can repeat an import another window replaced.
 * The same stored text hands back the same map.
 */
function current(): CookieImportMemory {
  let stored: string | null | undefined;
  try {
    stored = globalThis.localStorage?.getItem(STORAGE_KEY);
  } catch {
    // Storage is unavailable: nothing is remembered.
  }
  if (stored === null || stored === undefined) return NOTHING;
  if (read?.stored !== stored) read = { stored, memory: parse(stored) };
  return read.memory;
}

function keep(next: CookieImportMemory): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(next)));
  } catch {
    // The import itself is done; only the shortcut to repeat it is lost.
  }
  for (const listener of listeners) listener();
}

// Another window of the app imported: what it remembered shows here too.
function onStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== STORAGE_KEY) return;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

/** Remembers the source of an import that put cookies into `profile`. */
export function rememberCookieImport(
  profile: StoredBrowserProfile,
  source: RememberedCookieImport,
): void {
  const next = new Map(current());
  next.set(browserProfileKey(profile), source);
  keep(next);
}

/** Forgets the source remembered for `profile`, as when it is no longer on this Mac. */
export function forgetCookieImport(profile: StoredBrowserProfile): void {
  const next = new Map(current());
  if (!next.delete(browserProfileKey(profile))) return;
  keep(next);
}

/** The source remembered for `profile`, if any. */
export function rememberedCookieImport(
  profile: StoredBrowserProfile | undefined,
  from: CookieImportMemory = current(),
): RememberedCookieImport | undefined {
  return profile === undefined ? undefined : from.get(browserProfileKey(profile));
}

/** Every remembered source; re-renders when an import changes one. */
export function useCookieImportMemory(): CookieImportMemory {
  return useSyncExternalStore(subscribe, current, current);
}

/** A source as a menu names it: the browser, then its profile. */
export function cookieImportSourceName(source: RememberedCookieImport): string {
  return `${source.browserLabel} · ${source.sourceProfileLabel}`;
}
