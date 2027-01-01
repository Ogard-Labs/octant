/** Where this device keeps the words the list host does not hold yet: an entry for each note and window. */
export const NOTE_DRAFTS_STORAGE = "octant.notes.unsaved.v1:";

/** Whether any are kept here, for a window that loses its whole storage when it closes. */
export function hasStoredNoteDrafts(): boolean {
  try {
    const { localStorage } = globalThis;
    for (let at = 0; at < localStorage.length; at += 1)
      if (localStorage.key(at)?.startsWith(NOTE_DRAFTS_STORAGE)) return true;
  } catch {
    // No storage here, so nothing is kept in it.
  }
  return false;
}
