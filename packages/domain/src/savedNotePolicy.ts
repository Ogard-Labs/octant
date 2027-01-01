import type { UtcTimestamp } from "@octant/contracts";
import {
  SAVED_NOTE_CREATED,
  SAVED_NOTE_DELETED,
  SAVED_NOTE_EDITED,
  SAVED_NOTE_LIST_MAX,
  SAVED_NOTE_LIST_MAX_CHARACTERS,
  SAVED_NOTE_PROJECTS_SET,
  SAVED_NOTE_TAGS_SET,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNote,
  type SavedNoteCommand,
  type SavedNoteEvent,
  type SavedNoteId,
  type SavedNoteKind,
} from "@octant/contracts/saved-notes";
import type { TodoRefusalReason } from "@octant/contracts/todos";
import {
  sameTodoProjects,
  sameTodoTags,
  todoTextForJournal,
  todoTitleForJournal,
  uniqueTodoProjects,
  uniqueTodoTags,
} from "./todoPolicy";

/**
 * A note or prompt as the list host keeps it: the view a client reads, plus
 * the version at which its title or text last changed. As for a to-do, a tag
 * or Project set on another device does not make a person's edit stale.
 */
export interface SavedNoteRecord {
  readonly note: SavedNote;
  readonly textVersion: number;
}

export interface SavedNoteListState {
  readonly notes: ReadonlyMap<string, SavedNoteRecord>;
  /** Ids of deleted notes and prompts; adding one again is refused. */
  readonly deleted: ReadonlySet<string>;
}

export type SavedNoteDecision =
  | {
      readonly kind: "append";
      readonly noteId: SavedNoteId;
      /** The version the event was decided on. */
      readonly expectedVersion: number;
      readonly event: SavedNoteEvent;
    }
  | { readonly kind: "unchanged" }
  | { readonly kind: "refused"; readonly reason: TodoRefusalReason; readonly message: string };

const unchanged: SavedNoteDecision = { kind: "unchanged" };

function refused(reason: TodoRefusalReason, message: string): SavedNoteDecision {
  return { kind: "refused", reason, message };
}

function append(record: SavedNoteRecord, event: SavedNoteEvent): SavedNoteDecision {
  return {
    kind: "append",
    noteId: record.note.id,
    expectedVersion: record.note.version,
    event,
  };
}

/** An edit, or a draft sent again, that was written on other words than the host has now. */
function changedElsewhere(note: SavedNote): SavedNoteDecision {
  return refused(
    "changed-elsewhere",
    `This ${note.kind} was changed on another device. Check the new text, then edit again.`,
  );
}

/** The list as a person sees it: the most recently changed first, then by id. */
export function savedNotesInOrder(notes: Iterable<SavedNote>): ReadonlyArray<SavedNote> {
  return [...notes].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || String(a.id).localeCompare(String(b.id)),
  );
}

/** Why this text cannot be kept, if it cannot; `replaced` is the text it takes the place of. */
function refuseText(
  state: SavedNoteListState,
  kind: SavedNoteKind,
  text: string,
  replaced: string,
): SavedNoteDecision | undefined {
  if (kind === "prompt" && text.trim() === "") {
    return refused("malformed", "A prompt needs its text.");
  }
  // An edit that adds no text is never what fills the list.
  if (text.length <= replaced.length) return undefined;
  let total = text.length - replaced.length;
  for (const { note } of state.notes.values()) total += note.text.length;
  if (total <= SAVED_NOTE_LIST_MAX_CHARACTERS) return undefined;
  return refused(
    "list-full",
    "Your notes and prompts hold as much text as the list can keep. Delete some, or shorten this one.",
  );
}

/** What a command does to the notes and prompts, decided before anything is appended. */
export function decideSavedNoteCommand(
  state: SavedNoteListState,
  command: SavedNoteCommand,
): SavedNoteDecision {
  if (command.kind === "add-saved-note") {
    const id = String(command.noteId);
    if (state.deleted.has(id)) return refused("not-found", "That note or prompt was deleted.");
    const title = todoTitleForJournal(command.title);
    const text = todoTextForJournal(command.text, SAVED_NOTE_TEXT_MAX_CHARACTERS);
    const kept = state.notes.get(id)?.note;
    // A draft whose answer was lost is sent again, perhaps with more in it.
    if (kept !== undefined)
      return title === kept.title && text === kept.text ? unchanged : changedElsewhere(kept);
    if (state.notes.size >= SAVED_NOTE_LIST_MAX) {
      return refused(
        "list-full",
        `The list holds ${String(SAVED_NOTE_LIST_MAX)} notes and prompts. Delete some to add more.`,
      );
    }
    return (
      refuseText(state, command.noteKind, text, "") ?? {
        kind: "append",
        noteId: command.noteId,
        expectedVersion: 0,
        event: {
          eventName: SAVED_NOTE_CREATED,
          payload: {
            noteId: command.noteId,
            kind: command.noteKind,
            title,
            text,
            projects: uniqueTodoProjects(command.projects ?? []),
            tags: uniqueTodoTags(command.tags ?? []),
          },
        },
      }
    );
  }

  const record = state.notes.get(String(command.noteId));
  if (record === undefined) {
    const { noteId } = command;
    // Its first save may still be on its way, and is not to bring it back.
    if (command.kind === "delete-saved-note" && !state.deleted.has(String(noteId)))
      return {
        kind: "append",
        noteId,
        expectedVersion: 0,
        event: { eventName: SAVED_NOTE_DELETED, payload: { noteId } },
      };
    return refused("not-found", "That note or prompt is not in the list.");
  }
  const note = record.note;

  switch (command.kind) {
    case "edit-saved-note": {
      if (command.expectedVersion > note.version) {
        return refused("malformed", `That version of the ${note.kind} does not exist.`);
      }
      const title = todoTitleForJournal(command.title);
      const text = todoTextForJournal(command.text, SAVED_NOTE_TEXT_MAX_CHARACTERS);
      // The words it asks for are there, also when they came from a save whose answer was lost.
      if (title === note.title && text === note.text) return unchanged;
      if (record.textVersion > command.expectedVersion) return changedElsewhere(note);
      return (
        refuseText(state, note.kind, text, note.text) ??
        append(record, {
          eventName: SAVED_NOTE_EDITED,
          payload: { noteId: note.id, title, text },
        })
      );
    }
    case "set-saved-note-projects": {
      const projects = uniqueTodoProjects(command.projects);
      if (sameTodoProjects(projects, note.projects)) return unchanged;
      return append(record, {
        eventName: SAVED_NOTE_PROJECTS_SET,
        payload: { noteId: note.id, projects },
      });
    }
    case "set-saved-note-tags": {
      const tags = uniqueTodoTags(command.tags);
      if (sameTodoTags(tags, note.tags)) return unchanged;
      return append(record, { eventName: SAVED_NOTE_TAGS_SET, payload: { noteId: note.id, tags } });
    }
    case "delete-saved-note":
      return append(record, { eventName: SAVED_NOTE_DELETED, payload: { noteId: note.id } });
  }
}

/**
 * A note or prompt after one of its events. Replaying its events in order from
 * nothing gives the record the host kept; a delete gives nothing.
 */
export function applySavedNoteEvent(
  record: SavedNoteRecord | undefined,
  event: SavedNoteEvent,
  committed: { readonly version: number; readonly occurredAt: UtcTimestamp },
): SavedNoteRecord | undefined {
  const touched = { version: committed.version, updatedAt: committed.occurredAt };
  if (event.eventName === SAVED_NOTE_CREATED) {
    const { noteId, ...created } = event.payload;
    return {
      textVersion: committed.version,
      note: { id: noteId, ...created, createdAt: committed.occurredAt, ...touched },
    };
  }
  if (record === undefined) return undefined;
  const note = record.note;
  switch (event.eventName) {
    case SAVED_NOTE_EDITED:
      return {
        textVersion: committed.version,
        note: { ...note, title: event.payload.title, text: event.payload.text, ...touched },
      };
    case SAVED_NOTE_PROJECTS_SET:
      return { ...record, note: { ...note, projects: event.payload.projects, ...touched } };
    case SAVED_NOTE_TAGS_SET:
      return { ...record, note: { ...note, tags: event.payload.tags, ...touched } };
    case SAVED_NOTE_DELETED:
      return undefined;
  }
}
