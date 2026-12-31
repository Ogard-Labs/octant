import type { SavedNoteClient } from "@octant/client-runtime/saved-note-client";
import type { SavedNoteCommand, SavedNoteListView } from "@octant/contracts/saved-notes";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import {
  SavedNotesContext,
  type SavedNoteChangeOutcome,
  type SavedNotesSource,
} from "./savedNotes";
import { useHostList, type HostListPlace, type HostListWords } from "./useHostList";

const WORDS: HostListWords = {
  unread: "Your notes and prompts could not be read.",
  unsaved: "The change could not be saved.",
  unavailable: "Notes and prompts are not available.",
};

/** What the window says of a list host from before notes and prompts. */
export function notesNeedNewerHost(computer: string): string {
  return `Notes and prompts need a newer Octant on ${computer}.`;
}

/**
 * The window's one reader of the person's notes and prompts, beside their to-dos
 * on the same host. It reads only while something in the window holds it.
 */
export function SavedNotesProvider(props: {
  readonly client: SavedNoteClient | undefined;
  readonly revision: number | undefined;
  readonly place: HostListPlace;
  readonly children: ReactNode;
}) {
  const [holders, setHolders] = useState(0);
  const hold = useCallback(() => {
    let held = true;
    setHolders((count) => count + 1);
    return () => {
      if (held) setHolders((count) => count - 1);
      held = false;
    };
  }, []);
  const list = useHostList<SavedNoteListView, SavedNoteCommand>(
    props.client,
    WORDS,
    props.revision,
    { ...props.place, active: holders > 0 },
  );
  const { read, change: send, answered } = list;
  const change = useCallback(
    async (command: SavedNoteCommand): Promise<SavedNoteChangeOutcome> => {
      const outcome = await send(command);
      return outcome.status === "saved" ? { status: "saved", view: answered() } : outcome;
    },
    [answered, send],
  );
  const source = useMemo((): SavedNotesSource => ({ read, change, hold }), [read, change, hold]);
  return <SavedNotesContext value={source}>{props.children}</SavedNotesContext>;
}
