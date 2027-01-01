import { shortAge } from "@octant/domain/short-age";
import type { SavedNote, SavedNoteKind } from "@octant/contracts/saved-notes";
import type { TodoProjectLink } from "@octant/contracts/todos";
import { interfaceLocale } from "../theme/interfaceLocale";
import type { NoteDraft, NoteWords } from "./noteDraftModel";
import type { HeldNote } from "./noteDrafts";
import { firstLineTitle, plainLine } from "./noteTitle";

/** How much of a text a row can ever show. */
const ROW_WORDS_FROM = 400;
const ROW_WORDS = 160;

/** What is saved: without a title of its own a text goes by its first line. */
export function wordsToSave(kind: SavedNoteKind, words: NoteWords): NoteWords {
  const title = words.title.trim();
  return { title: title === "" ? firstLineTitle(words.text, kind) : title, text: words.text };
}

/**
 * The words after the text was typed in. A title that is only the text's first
 * line follows it, so a note saved in the middle of its first word is not
 * called by half of it for good. One the person wrote stays.
 */
export function withText(kind: SavedNoteKind, words: NoteWords, text: string): NoteWords {
  if (words.title === "" || words.title !== firstLineTitle(words.text, kind))
    return { ...words, text };
  const title = firstLineTitle(text, kind);
  return { title: title === "" ? words.title : title, text };
}

/** What goes into a message or on the clipboard: a prompt is its text, a note its title too. */
export function wordsToUse(kind: SavedNoteKind, words: NoteWords): string {
  const { title, text } = wordsToSave(kind, words);
  if (kind === "prompt" || title === firstLineTitle(text, kind)) return text;
  return text.trim() === "" ? title : `${title}\n\n${text}`;
}

/** What one being written is called, also while it has no words to go by. */
export function draftTitle(draft: NoteDraft): string {
  const { title } = wordsToSave(draft.kind, draft);
  return title || draft.base?.title || (draft.kind === "note" ? "New note" : "New prompt");
}

/** The start of the text on one line, without the title a row already shows. */
function firstWords(kind: SavedNoteKind, words: NoteWords): string {
  const start = words.text
    .trimStart()
    .slice(0, ROW_WORDS_FROM)
    .split(/[\r\n]+/)
    .map((line) => plainLine(line.trim(), kind))
    .filter((line) => line !== "")
    .join(" ");
  const { title } = wordsToSave(kind, words);
  const rest = start.startsWith(title) ? start.slice(title.length) : start;
  return rest.trim().slice(0, ROW_WORDS);
}

export interface NoteRow {
  readonly id: string;
  readonly title: string;
  readonly words: string;
  readonly changedAt: string;
  /** A save failed or could not be sent; the words are on this device only. */
  readonly unsaved: boolean;
  readonly projects: ReadonlyArray<TodoProjectLink>;
  readonly tags: ReadonlyArray<string>;
}

/** A note nobody is writing in keeps one row, so typing in another draws no list again. */
const restingRows = new WeakMap<SavedNote, NoteRow>();

function rowOf(note: SavedNote, held: HeldNote | undefined): NoteRow {
  const resting = held === undefined ? restingRows.get(note) : undefined;
  if (resting !== undefined) return resting;
  const words = held?.draft ?? note;
  const row = {
    id: String(note.id),
    title: wordsToSave(note.kind, words).title || note.title,
    words: firstWords(note.kind, words),
    changedAt: note.updatedAt,
    unsaved: held?.unsaved ?? false,
    projects: held?.draft.placed?.projects ?? note.projects,
    tags: held?.draft.placed?.tags ?? note.tags,
  };
  if (held === undefined) restingRows.set(note, row);
  return row;
}

/**
 * The list of one kind: what is being written for the first time on top, then
 * notes by last change and prompts by name.
 */
export function noteRows(
  kind: SavedNoteKind,
  notes: ReadonlyArray<SavedNote>,
  held: ReadonlyMap<string, HeldNote>,
): ReadonlyArray<NoteRow> {
  const saved = notes.filter((note) => note.kind === kind);
  const known = new Set(saved.map((note) => String(note.id)));
  const rows = saved.map((note) => rowOf(note, held.get(String(note.id))));
  if (kind === "prompt") {
    const byName = new Intl.Collator(interfaceLocale, { numeric: true, sensitivity: "base" });
    rows.sort((one, other) => byName.compare(one.title, other.title));
  } else {
    rows.sort((one, other) => other.changedAt.localeCompare(one.changedAt));
  }
  const first = [...held.values()]
    .filter(({ draft }) => draft.kind === kind && !known.has(draft.id))
    .sort((one, other) => other.draft.changedAt.localeCompare(one.draft.changedAt))
    .map(({ draft, unsaved }): NoteRow => ({
      id: draft.id,
      title: draftTitle(draft),
      words: firstWords(kind, draft),
      changedAt: draft.changedAt,
      unsaved,
      projects: draft.projects,
      tags: draft.tags,
    }));
  return [...first, ...rows];
}

/** The row changed last, whatever the list is ordered by: what the page opens on. */
export function mostRecentRow(rows: ReadonlyArray<NoteRow>): NoteRow | undefined {
  return rows.reduce<NoteRow | undefined>(
    (latest, row) => (latest === undefined || row.changedAt > latest.changedAt ? row : latest),
    undefined,
  );
}

/** The ids of what holds the searched words, in title, text or tags. */
export function searchNotes(
  search: string,
  notes: ReadonlyArray<SavedNote>,
  held: ReadonlyMap<string, HeldNote>,
): ReadonlySet<string> | undefined {
  const wanted = search.trim().toLocaleLowerCase();
  if (wanted === "") return undefined;
  const found = new Set<string>();
  const look = (id: string, words: NoteWords, tags: ReadonlyArray<string>) => {
    if (
      [words.title, words.text, ...tags].some((said) => said.toLocaleLowerCase().includes(wanted))
    )
      found.add(id);
  };
  for (const note of notes) {
    const id = String(note.id);
    look(id, held.get(id)?.draft ?? note, note.tags);
  }
  for (const { draft } of held.values()) look(draft.id, draft, draft.tags);
  return found;
}

/** Where the caret stands once the host put other words in the text's place. */
export function caretAfter(before: string, after: string, caret: number): number {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start += 1;
  if (caret <= start) return caret;
  let end = 0;
  while (end < shorter - start && before.at(-1 - end) === after.at(-1 - end)) end += 1;
  return caret >= before.length - end ? caret + after.length - before.length : after.length - end;
}

/** "just now", "3d ago": when it last changed, in the open one's own line. */
export function changedAgo(at: string, now: number): string | undefined {
  const age = shortAge(at, now);
  return age === undefined ? undefined : age === "now" ? "just now" : `${age} ago`;
}
