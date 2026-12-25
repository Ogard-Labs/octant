import {
  parseKeybindingOverrides,
  resolveKeybindings,
  type OctantKeybindingActionId,
  type OctantKeybindings,
} from "@octant/domain";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { isApplePlatform, isDesktopApp } from "../platform";

export const KEYBINDINGS_STORAGE_KEY = "octant.keybindings.v1";

/**
 * The user's chord overrides for this client.
 *
 * Deliberately per-client and deliberately local: a keybinding decides which
 * panel a key opens on the keyboard in front of the user, and nothing it opens
 * can reach an effect the server has not already authorized. Storing it here
 * keeps a preference about one keyboard out of the authoritative journal.
 */
export interface KeybindingStore {
  readonly getSnapshot: () => string;
  readonly write: (document: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * Reading the property is itself the risk: a browser with site data blocked
 * throws `SecurityError` from the `localStorage` getter rather than from any
 * later call, so a default argument that names it would fail before this
 * store's own refusal handling could hold anything in memory.
 */
function defaultKeybindingStorage(): Pick<Storage, "getItem" | "setItem"> | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function createKeybindingStore(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined = defaultKeybindingStorage(),
): KeybindingStore {
  const listeners = new Set<() => void>();
  // Held only while storage refuses the document.
  let unpersisted: string | undefined;
  // In-memory cache while subscribed so `useSyncExternalStore` does not invoke
  // synchronous `localStorage.getItem` on every render.
  let cached: string | undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== KEYBINDINGS_STORAGE_KEY) return;
    cached = undefined;
    for (const listener of listeners) listener();
  };
  function read(): string {
    if (unpersisted !== undefined) return unpersisted;
    if (listeners.size > 0 && cached !== undefined) return cached;
    if (storage === undefined) return "";
    try {
      const value = storage.getItem(KEYBINDINGS_STORAGE_KEY) ?? "";
      if (listeners.size > 0) cached = value;
      return value;
    } catch {
      return "";
    }
  }

  return {
    getSnapshot: read,
    write: (document) => {
      try {
        if (storage === undefined) throw new Error("No storage.");
        storage.setItem(KEYBINDINGS_STORAGE_KEY, document);
        unpersisted = undefined;
        if (listeners.size > 0) cached = document;
      } catch {
        // Persistence is best-effort, but the chord still has to take effect
        // for this sitting: without the document in hand the next read would
        // return the old one and the change would appear not to have happened.
        unpersisted = document;
      }
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      const first = listeners.size === 0;
      listeners.add(listener);
      if (first && typeof window !== "undefined") {
        window.addEventListener("storage", onStorage);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          cached = undefined;
          if (typeof window !== "undefined") {
            window.removeEventListener("storage", onStorage);
          }
        }
      };
    },
  };
}

const defaultStore = createKeybindingStore();

export interface KeybindingController {
  /** The effective chords, plus whatever could not be applied. */
  readonly keybindings: OctantKeybindings;
  /** The JSON document as the user last saved it. */
  readonly document: string;
  /** Why the saved document could not be read, when it could not be. */
  readonly documentError?: string;
  /** Replace the whole document. Rejects malformed JSON without saving it. */
  readonly saveDocument: (document: string) => string | undefined;
  /** Bind one action, leaving the rest of the document alone. */
  readonly bind: (actionId: OctantKeybindingActionId, chord: string) => void;
  /** Bind a set of actions in one write, as one row that stands for all of them. */
  readonly bindAll: (chords: ReadonlyMap<OctantKeybindingActionId, string>) => void;
  /** Drop these actions' overrides, returning each to its default. */
  readonly reset: (...actionIds: ReadonlyArray<OctantKeybindingActionId>) => void;
  readonly resetAll: () => void;
}

export function useKeybindings(store: KeybindingStore = defaultStore): KeybindingController {
  const document = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const parsed = useMemo(() => parseKeybindingOverrides(document), [document]);
  const keybindings = useMemo(
    () =>
      resolveKeybindings(
        parsed.status === "ok" ? parsed.overrides : {},
        isApplePlatform(),
        isDesktopApp(),
      ),
    [parsed],
  );

  const saveDocument = useCallback(
    (next: string): string | undefined => {
      const candidate = parseKeybindingOverrides(next);
      if (candidate.status !== "ok") return candidate.reason;
      store.write(next);
      return undefined;
    },
    [store],
  );

  const writeOverrides = useCallback(
    (overrides: Record<string, string>) => {
      store.write(
        Object.keys(overrides).length === 0 ? "" : `${JSON.stringify(overrides, null, 2)}\n`,
      );
    },
    [store],
  );

  const bind = useCallback(
    (actionId: OctantKeybindingActionId, chord: string) => {
      const current = parsed.status === "ok" ? parsed.overrides : {};
      writeOverrides({ ...current, [actionId]: chord });
    },
    [parsed, writeOverrides],
  );

  const bindAll = useCallback(
    (chords: ReadonlyMap<OctantKeybindingActionId, string>) => {
      const current = parsed.status === "ok" ? parsed.overrides : {};
      writeOverrides({ ...current, ...Object.fromEntries(chords) });
    },
    [parsed, writeOverrides],
  );

  const reset = useCallback(
    (...actionIds: ReadonlyArray<OctantKeybindingActionId>) => {
      const dropped = new Set<string>(actionIds);
      const current = parsed.status === "ok" ? parsed.overrides : {};
      writeOverrides(
        Object.fromEntries(Object.entries(current).filter(([actionId]) => !dropped.has(actionId))),
      );
    },
    [parsed, writeOverrides],
  );

  const resetAll = useCallback(() => store.write(""), [store]);

  return {
    keybindings,
    document,
    ...(parsed.status === "ok" ? {} : { documentError: parsed.reason }),
    saveDocument,
    bind,
    bindAll,
    reset,
    resetAll,
  };
}
