import { decodeSavedNoteId, type SavedNoteKind } from "@octant/contracts/saved-notes";
import { firstLineTitle } from "./noteTitle";
import type { SavedNotes } from "./savedNotes";

export type SaveNoteOutcome =
  | { readonly status: "saved"; readonly title: string }
  | { readonly status: "not-saved"; readonly why: string };

/** Keeps `text` under its own first line. The answer is in the host's words where it refuses. */
export async function saveNote(
  change: SavedNotes["change"],
  note: { readonly kind: SavedNoteKind; readonly text: string },
): Promise<SaveNoteOutcome> {
  const title = firstLineTitle(note.text, note.kind) || (note.kind === "note" ? "Note" : "Prompt");
  const outcome = await change({
    kind: "add-saved-note",
    noteId: decodeSavedNoteId(crypto.randomUUID()),
    noteKind: note.kind,
    title,
    text: note.text,
  });
  if (outcome.status === "saved") return { status: "saved", title };
  return {
    status: "not-saved",
    why: outcome.status === "refused" ? outcome.refusal.message : outcome.message,
  };
}
