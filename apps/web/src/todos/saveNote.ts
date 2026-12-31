import { decodeSavedNoteId, type SavedNoteKind } from "@octant/contracts/saved-notes";
import { firstLineTitle } from "./noteTitle";
import type { SavedNotes } from "./savedNotes";

export type SaveNoteOutcome =
  | { readonly status: "saved"; readonly title: string }
  | { readonly status: "not-saved"; readonly why: string };

/** Keeps `text` under its first line, or that of the part which names it. A refusal is in the host's words. */
export async function saveNote(
  change: SavedNotes["change"],
  note: { readonly kind: SavedNoteKind; readonly text: string; readonly named?: string },
): Promise<SaveNoteOutcome> {
  const title =
    firstLineTitle(note.named ?? note.text, note.kind) ||
    (note.kind === "note" ? "Note" : "Prompt");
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
