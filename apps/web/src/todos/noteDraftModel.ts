import {
  decodeSavedNoteCommand,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNote,
  type SavedNoteCommand,
  type SavedNoteKind,
} from "@octant/contracts/saved-notes";
import type { TodoProjectLink } from "@octant/contracts/todos";
import { wordsToSave } from "./savedNoteModel";

export interface NoteWords {
  readonly title: string;
  readonly text: string;
}

/** Where a note or prompt belongs. */
export interface NotePlaces {
  readonly projects: ReadonlyArray<TodoProjectLink>;
  readonly tags: ReadonlyArray<string>;
}

/**
 * A note or prompt as written on this device and not yet kept by the list host.
 * A new one takes its places along; a kept one's are set on the host at once.
 */
export interface NoteDraft extends NoteWords, NotePlaces {
  readonly id: string;
  readonly kind: SavedNoteKind;
  /** Where it was put after a first save was sent, while the host may have it as it was before. */
  readonly placed?: Partial<NotePlaces>;
  /** What the host held when the writing began; absent for one it is not known to have. */
  readonly base?: NoteWords & { readonly version: number };
  /** Sent on `base` and not answered, yet or ever: the host may hold any of these as its own. */
  readonly sent: ReadonlyArray<NoteWords>;
  /** The changes in it: the last one of each line of them, which is one window's in this text. */
  readonly steps: Readonly<Record<string, number>>;
  readonly changedAt: string;
}

/** What the host has of one, from its list or from a window that saved it. */
export type HostNote = NoteWords & NotePlaces & Pick<SavedNote, "version">;

/** How much unanswered tries may hold together: many short ones, or five whole texts. */
const TRIES_CHARACTERS = 5 * SAVED_NOTE_TEXT_MAX_CHARACTERS;

/** The host took the first that came and refused the rest, so the first stays and then the last. */
export function remembered(tries: ReadonlyArray<NoteWords>): ReadonlyArray<NoteWords> {
  const kept = [...tries];
  const characters = () => kept.reduce((sum, { text }) => sum + text.length, 0);
  while (characters() > TRIES_CHARACTERS) kept.splice(1, 1);
  return kept;
}

export function sameWords(one: NoteWords, other: NoteWords): boolean {
  return one.title === other.title && one.text === other.text;
}

export function isEmpty(draft: NoteWords): boolean {
  return draft.title.trim() === "" && draft.text.trim() === "";
}

/** The host is known to hold all of it already. */
export function isSaved({ kind, base, sent, placed, ...words }: NoteDraft): boolean {
  if (base === undefined || sent.length > 0 || placed !== undefined) return false;
  return sameWords(wordsToSave(kind, words), base);
}

/** The tries left in `draft` once `sent` is answered. Those on a later version are other ones. */
export function triesAfter(draft: NoteDraft, sent: NoteDraft): ReadonlyArray<NoteWords> {
  if (draft.base?.version !== sent.base?.version) return draft.sent;
  const answered = wordsToSave(sent.kind, sent);
  return draft.sent.filter((words) => !sameWords(words, answered));
}

/** Nothing in it has to be kept on this device. */
export function isOver(draft: NoteDraft): boolean {
  return isEmpty(draft) || isSaved(draft);
}

/** The host has it, or may have: a first save was sent, whatever was heard of it. */
export function mayBeOnHost({ base, sent }: NoteDraft): boolean {
  return base !== undefined || sent.length > 0;
}

/** Whether `one` has every change `other` has: it is the same, or was written on top of it. */
export function holds(one: Pick<NoteDraft, "steps">, other: Pick<NoteDraft, "steps">): boolean {
  return Object.entries(other.steps).every(([writer, step]) => (one.steps[writer] ?? 0) >= step);
}

/** One that holds both. */
export function together(one: NoteDraft["steps"], other: NoteDraft["steps"]): NoteDraft["steps"] {
  const steps = { ...one };
  for (const [writer, step] of Object.entries(other))
    steps[writer] = Math.max(step, steps[writer] ?? 0);
  return steps;
}

/** Both on the same words of the host's. A tag set there since counts its version up, yet refuses no try. */
function onSameWords({ base: one }: NoteDraft, { base: other }: NoteDraft): boolean {
  return one === undefined || other === undefined ? one === other : sameWords(one, other);
}

/** The same words in two windows, with what either knows of the host: the later of it, and every try. */
export function knowingBoth(one: NoteDraft, other: NoteDraft): NoteDraft {
  const later = (one.base?.version ?? 0) < (other.base?.version ?? 0) ? other : one;
  const earlier = later === one ? other : one;
  const { placed, ...known } = later;
  // Where one of them has told the host where it belongs, it no longer waits in the other.
  const both = placed === undefined || earlier.placed === undefined ? known : later;
  if (!onSameWords(earlier, later)) return both;
  const more = earlier.sent.filter((words) => !later.sent.some((each) => sameWords(each, words)));
  return { ...both, sent: remembered([...later.sent, ...more]) };
}

/** The change that saves the draft, or nothing while there is too little or too much to save. */
export function commandFor(draft: NoteDraft): SavedNoteCommand | undefined {
  const { title, text } = wordsToSave(draft.kind, draft);
  if (title === "" || (draft.kind === "prompt" && text.trim() === "")) return undefined;
  try {
    return decodeSavedNoteCommand(
      draft.base === undefined
        ? {
            kind: "add-saved-note",
            noteId: draft.id,
            noteKind: draft.kind,
            title,
            text,
            projects: draft.projects,
            tags: draft.tags,
          }
        : {
            kind: "edit-saved-note",
            noteId: draft.id,
            expectedVersion: draft.base.version,
            title,
            text,
          },
    );
  } catch {
    return undefined;
  }
}

/** Reads back only what this file wrote; anything else is no draft. */
export function draftFrom(stored: string | null): NoteDraft | undefined {
  if (stored === null) return undefined;
  try {
    const draft: NoteDraft = JSON.parse(stored);
    const { base } = draft;
    const read = {
      kind: "add-saved-note",
      noteId: draft.id,
      noteKind: draft.kind,
      title: "Read back",
      // One too long to save waits here for the person to shorten it.
      text: draft.text.slice(0, SAVED_NOTE_TEXT_MAX_CHARACTERS),
      projects: draft.projects,
      tags: draft.tags,
    };
    decodeSavedNoteCommand(read);
    decodeSavedNoteCommand({ ...read, ...draft.placed });
    for (const { title, text } of draft.sent) decodeSavedNoteCommand({ ...read, title, text });
    if (typeof draft.title !== "string" || Number.isNaN(Date.parse(draft.changedAt)))
      return undefined;
    if (!Object.values(draft.steps).every(Number.isInteger)) return undefined;
    if (base !== undefined)
      decodeSavedNoteCommand({
        kind: "edit-saved-note",
        noteId: draft.id,
        expectedVersion: base.version,
        title: base.title,
        text: base.text,
      });
    return draft;
  } catch {
    return undefined;
  }
}

/** Not where only the spaces a title ends in differ: the person may be about to go on from them. */
export function mayRetitle(draft: NoteWords, note: NoteWords): boolean {
  return draft.title === note.title || draft.title.trim() !== note.title;
}

/**
 * The draft as an edit of the note the host now holds. Once the words there are
 * others than it was written on, no earlier try can still be taken.
 */
export function onto(draft: NoteDraft, note: HostNote): NoteDraft {
  const { title, text, version, projects, tags } = note;
  const sent = draft.base !== undefined && sameWords(draft.base, note) ? draft.sent : [];
  return { ...draft, projects, tags, ...draft.placed, base: { title, text, version }, sent };
}

/** The note as the host holds it, ready to be written in. */
export function draftOf(note: SavedNote): NoteDraft {
  const { kind, title, text, projects, tags, updatedAt } = note;
  const words = { id: String(note.id), kind, title, text, projects, tags };
  return onto({ ...words, sent: [], steps: {}, changedAt: updatedAt }, note);
}
