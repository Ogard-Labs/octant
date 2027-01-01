import type { SavedNotesRead, SavedNotesSource } from "./savedNotes";

/** A window's list for a test: nothing read yet, and every change succeeds. */
export function savedNotesSource(
  read: SavedNotesRead = { status: "loading" },
  more: Partial<SavedNotesSource> = {},
): SavedNotesSource {
  return {
    read,
    change: async () => ({ status: "saved" }),
    hold: () => () => undefined,
    ...more,
  };
}
