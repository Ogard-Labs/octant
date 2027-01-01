import type { SavedNoteCommand, SavedNoteListView } from "@octant/contracts/saved-notes";
import { createContext, use, useEffect } from "react";
import type { HostListChangeOutcome, HostListRead } from "./useHostList";

export type SavedNotesRead = HostListRead<SavedNoteListView>;
export type SavedNoteChangeOutcome = HostListChangeOutcome<SavedNoteListView>;

/** The person's notes and prompts as this window knows them. */
export interface SavedNotes {
  readonly read: SavedNotesRead;
  readonly change: (command: SavedNoteCommand) => Promise<SavedNoteChangeOutcome>;
}

export interface SavedNotesSource extends SavedNotes {
  /** Keeps the list read and fresh until the returned release is called. */
  readonly hold: () => () => void;
}

/** Provided by the window; absent where no list can be read. */
export const SavedNotesContext = createContext<SavedNotesSource | undefined>(undefined);

/**
 * The notes and prompts of this window's list. The list is read only while a
 * caller is active, so a window that shows none of them never asks for them.
 */
export function useSavedNotes(active: boolean): SavedNotes | undefined {
  const source = use(SavedNotesContext);
  const hold = source?.hold;
  useEffect(() => (active ? hold?.() : undefined), [active, hold]);
  return source;
}
