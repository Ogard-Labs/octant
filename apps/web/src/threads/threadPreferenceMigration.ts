// Browser and session storage live outside the host database. Read each
// preference at its first use, including project and dock keys with opaque IDs.
export const THREAD_READ_KEYS = {
  text: {
    storageKey: "octant.thread.text.readCursors.v2",
    legacyStorageKey: "octant.chat.readCursors.v1",
  },
  folder: { storageKey: "octant.thread.folder.readCursors.v2" },
  checkout: {
    storageKey: "octant.thread.checkout.readCursors.v2",
    legacyStorageKey: "octant.code.readCursors.v1",
  },
} as const;

const prefixes = [
  ["octant.thread.folder.dock-shell.v1:", "octant.work-dock-shell.v1:"],
  ["octant.thread.text.", "octant.chat."],
  ["octant.thread.folder.", "octant.work."],
  ["octant.thread.checkout.", "octant.code."],
] as const;

function previousKey(key: string): string | undefined {
  for (const [current, previous] of prefixes) {
    if (key.startsWith(current)) return previous + key.slice(current.length);
  }
  return undefined;
}

type Store = Pick<Storage, "getItem"> & Partial<Pick<Storage, "setItem">>;

/** The current value wins, including an empty one. Keep the original bytes
 * available if storage is read-only or the browser runs out of space. */
export function readThreadPreference(storage: Store | undefined, key: string): string | null {
  if (storage === undefined) return null;
  const current = storage.getItem(key);
  if (current !== null) return current;
  const previous = previousKey(key);
  if (previous === undefined) return null;
  const saved = storage.getItem(previous);
  if (saved !== null && storage.setItem !== undefined) {
    try {
      storage.setItem(key, saved);
    } catch {
      // This window can still use the saved value. A later read can retry.
    }
  }
  return saved;
}

/** Closing a dock tab must retire every reference to its shell. */
export function forgetThreadPreference(
  storage: Pick<Storage, "removeItem"> | undefined,
  key: string,
): void {
  const previous = previousKey(key);
  if (previous !== undefined) storage?.removeItem(previous);
  storage?.removeItem(key);
}

/** The window and its workspace context precede the transcript key. */
export function currentTranscriptViewKey(key: string): string {
  return key.replace(/(^|:)transcript:work:([^:]+)$/, "$1transcript:thread.folder:$2");
}
