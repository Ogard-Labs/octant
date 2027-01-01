import { useState } from "react";
import { useSavedNotes, type SavedNotes } from "./savedNotes";

/** Why a text is not offered whole: it is never cut to fit. */
export const NOTE_TOO_LONG = "Too long to save";

export interface NoteSaving {
  readonly change: SavedNotes["change"];
  /** Why the list takes nothing now. It is read again while this stands, so it ends by itself. */
  readonly waits?: string;
}

/** Saving to the window's list from beside a text; undefined where the window has no list. */
export function useNoteSaving(): NoteSaving | undefined {
  // Only a list that failed is read for this: saving needs no list on screen.
  const [failed, setFailed] = useState(false);
  const notes = useSavedNotes(failed);
  const read = notes?.read;
  const fails = read?.status === "failed";
  if (fails !== failed) setFailed(fails);
  if (notes === undefined) return undefined;
  return { change: notes.change, ...(read?.status === "failed" ? { waits: read.message } : {}) };
}
