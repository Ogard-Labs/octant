import type { SavedNoteListView } from "@octant/contracts/saved-notes";
import type { OctantCommand } from "../palette/commandModel";

/** How many prompts a bare `/` shows; a query finds the rest. */
export const PROMPTS_AT_REST = 6;
/** More of a prompt's text than a row has room for. */
const ROW_WORDS = 160;

// Made once for each list that was read, whichever boxes and keys ask for it.
const rowsOf = new WeakMap<SavedNoteListView, ReadonlyArray<OctantCommand>>();

/** The saved prompts as `/` rows, each writing its whole text into the message. */
export function savedPromptCommands(
  view: SavedNoteListView | undefined,
): ReadonlyArray<OctantCommand> {
  if (view === undefined) return [];
  const known = rowsOf.get(view);
  if (known !== undefined) return known;
  const rows = view.notes
    .filter((note) => note.kind === "prompt")
    .map((note): OctantCommand => ({
      id: `saved-prompt:${String(note.id)}`,
      title: note.title,
      group: "Prompts",
      preview: firstWords(note.title, note.text),
      keywords: note.tags,
      action: { kind: "address", reference: note.text },
    }));
  rowsOf.set(view, rows);
  return rows;
}

/** A name taken from the text's own first words is not said twice: the row goes on after it. */
function firstWords(title: string, text: string): string {
  const start = text
    .slice(0, title.length + ROW_WORDS * 2)
    .replace(/\s+/g, " ")
    .trim();
  const rest = start.startsWith(title) ? start.slice(title.length) : start;
  if (/^[\p{L}\p{N}]/u.test(rest)) return start.slice(0, ROW_WORDS);
  return rest.replace(/^[\s.,:;!?…–—-]+/, "").slice(0, ROW_WORDS);
}

/**
 * What choosing a row writes. A space follows a text that ends in a name a list
 * would open on (`/review`, `@Ada`), and one that would run into the words after
 * it: written by a choice, it is ordinary text and asks for nothing more.
 */
export function spacedReference(reference: string, after: string): string {
  if (reference === "" || /\s$/.test(reference)) return reference;
  const last = reference.split(/\s/).at(-1) ?? "";
  return /^[/@#$]/.test(last) || /^\S/.test(after) ? `${reference} ` : reference;
}
