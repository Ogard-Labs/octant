import { decodeSavedNoteId, type SavedNoteKind } from "@octant/contracts/saved-notes";
import type { SavedNotes } from "./savedNotes";

const NAME_LIMIT = 80;
/** A line longer than any name can use, so a text of one endless line stays cheap to read. */
const LINE_LIMIT = 600;

export type SaveNoteOutcome =
  | { readonly status: "saved"; readonly title: string }
  | { readonly status: "not-saved"; readonly why: string };

/** Keeps `text` under its own first line. The answer is in the host's words where it refuses. */
export async function saveNote(
  change: SavedNotes["change"],
  note: { readonly kind: SavedNoteKind; readonly text: string },
): Promise<SaveNoteOutcome> {
  const title = savedNoteTitle(note.text, note.kind);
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

/**
 * A saved text's name: its first line with words, cut at a word. A note is a
 * reply's Markdown, so its marks are left out; a prompt's line is as written.
 */
export function savedNoteTitle(text: string, kind: SavedNoteKind): string {
  for (const line of text.split(/[\r\n]+/)) {
    const start = line.trim().slice(0, LINE_LIMIT);
    const words = (kind === "note" ? withoutMarks(start) : start).replace(/\s+/g, " ").trim();
    if (words !== "") return cutAtWord(words);
  }
  return kind === "note" ? "Note" : "Prompt";
}

function cutAtWord(words: string): string {
  if (words.length <= NAME_LIMIT) return words;
  const space = words.lastIndexOf(" ", NAME_LIMIT);
  // One word longer than a name is cut inside it, never through one character.
  return space > 0
    ? words.slice(0, space)
    : words.slice(0, NAME_LIMIT).replace(/[\uD800-\uDBFF]$/, "");
}

function withoutMarks(line: string): string {
  // A code fence, a rule and a table's divider hold no words of their own.
  if (/^(?:`{3,}|~{3,}|[-*_|:\s]+$)/.test(line)) return "";
  return line
    .replace(/^(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)+/, "")
    .replace(/\s+#+$/, "")
    .replace(/^\||\|$/g, "")
    .replace(/!?\[([^\][]*)\]\([^()\s]*(?:\s[^()]*)?\)/g, "$1")
    .replace(/\*\*|__|~~|`/g, "")
    .replace(/(?<![\p{L}\p{N}])([*_])(?=\S)([^*_]+)\1(?![\p{L}\p{N}])/gu, "$2")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1");
}
