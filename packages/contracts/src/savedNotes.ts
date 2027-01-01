import { Schema } from "effect";
import { PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { StableHostId } from "./remoteAccess";
import {
  TODO_MAX_PROJECTS,
  TODO_MAX_TAGS,
  TodoProjectLink,
  TodoRefused,
  TodoTag,
  TodoTitle,
} from "./todos";

/**
 * Notes and prompts the person keeps beside their to-dos, on the same list host
 * and under the same rules (docs/design/todos.md). A note is a text to come
 * back to, a prompt is one to send again. Neither reaches a model before the
 * person puts it in a message and sends it.
 */

export const SavedNoteId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("SavedNoteId"),
);
export type SavedNoteId = typeof SavedNoteId.Type;

export const SavedNoteKind = Schema.Literals(["note", "prompt"]);
export type SavedNoteKind = typeof SavedNoteKind.Type;

export const SAVED_NOTE_TEXT_MAX_CHARACTERS = 20_000;
/** Notes and prompts one list holds together. */
export const SAVED_NOTE_LIST_MAX = 1_000;
/**
 * Their text together. The whole list is one answer, and a paired computer takes
 * at most 16 MiB: this much text at three bytes a character fits beside every
 * title, tag and Project name at its bound.
 */
export const SAVED_NOTE_LIST_MAX_CHARACTERS = 2_500_000;

/** Empty for a note that is only its title. A prompt always has words. */
export const SavedNoteText = Schema.String.check(
  Schema.isMaxLength(SAVED_NOTE_TEXT_MAX_CHARACTERS),
);
export type SavedNoteText = typeof SavedNoteText.Type;

const SavedNoteProjects = Schema.Array(TodoProjectLink).check(
  Schema.isMaxLength(TODO_MAX_PROJECTS),
);
const SavedNoteTags = Schema.Array(TodoTag).check(Schema.isMaxLength(TODO_MAX_TAGS));

export const SavedNote = Schema.Struct({
  id: SavedNoteId,
  kind: SavedNoteKind,
  /** One line: what its row shows, and a prompt's name in the message box. */
  title: TodoTitle,
  text: SavedNoteText,
  projects: SavedNoteProjects,
  tags: SavedNoteTags,
  /** The aggregate version; an edit names the one it was made on. */
  version: PositiveInt,
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
});
export type SavedNote = typeof SavedNote.Type;

/**
 * Every note and prompt, the most recently changed first. Its length has no
 * bound here: one an import made too long must still be read, to be cut down.
 */
export const SavedNoteListView = Schema.Struct({
  kind: Schema.Literal("saved-note-list"),
  /** The list host's own id, which names that host's Projects in a link. */
  hostId: StableHostId,
  notes: Schema.Array(SavedNote),
});
export type SavedNoteListView = typeof SavedNoteListView.Type;

export const SavedNoteCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("add-saved-note"),
    noteId: SavedNoteId,
    noteKind: SavedNoteKind,
    title: TodoTitle,
    text: SavedNoteText,
    projects: Schema.optional(SavedNoteProjects),
    tags: Schema.optional(SavedNoteTags),
  }),
  Schema.Struct({
    kind: Schema.Literal("edit-saved-note"),
    noteId: SavedNoteId,
    expectedVersion: PositiveInt,
    title: TodoTitle,
    text: SavedNoteText,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-saved-note-projects"),
    noteId: SavedNoteId,
    projects: SavedNoteProjects,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-saved-note-tags"),
    noteId: SavedNoteId,
    tags: SavedNoteTags,
  }),
  Schema.Struct({
    kind: Schema.Literal("delete-saved-note"),
    noteId: SavedNoteId,
  }),
]);
export type SavedNoteCommand = typeof SavedNoteCommand.Type;

export const SavedNoteResult = Schema.Union([SavedNoteListView, TodoRefused]);
export type SavedNoteResult = typeof SavedNoteResult.Type;

export const SAVED_NOTE_AGGREGATE_TYPE = "saved-note";

export const SAVED_NOTE_CREATED = "saved-note.created@1";
export const SAVED_NOTE_EDITED = "saved-note.edited@1";
export const SAVED_NOTE_PROJECTS_SET = "saved-note.projects-set@1";
export const SAVED_NOTE_TAGS_SET = "saved-note.tags-set@1";
export const SAVED_NOTE_DELETED = "saved-note.deleted@1";

export const SavedNoteCreated = Schema.Struct({
  noteId: SavedNoteId,
  kind: SavedNoteKind,
  title: TodoTitle,
  text: SavedNoteText,
  projects: SavedNoteProjects,
  tags: SavedNoteTags,
});
export type SavedNoteCreated = typeof SavedNoteCreated.Type;

export const SavedNoteEdited = Schema.Struct({
  noteId: SavedNoteId,
  title: TodoTitle,
  text: SavedNoteText,
});
export type SavedNoteEdited = typeof SavedNoteEdited.Type;

export const SavedNoteProjectsSet = Schema.Struct({
  noteId: SavedNoteId,
  projects: SavedNoteProjects,
});
export type SavedNoteProjectsSet = typeof SavedNoteProjectsSet.Type;

export const SavedNoteTagsSet = Schema.Struct({
  noteId: SavedNoteId,
  tags: SavedNoteTags,
});
export type SavedNoteTagsSet = typeof SavedNoteTagsSet.Type;

export const SavedNoteDeleted = Schema.Struct({ noteId: SavedNoteId });
export type SavedNoteDeleted = typeof SavedNoteDeleted.Type;

/** One event a note's aggregate holds, by name. */
export type SavedNoteEvent =
  | { readonly eventName: typeof SAVED_NOTE_CREATED; readonly payload: SavedNoteCreated }
  | { readonly eventName: typeof SAVED_NOTE_EDITED; readonly payload: SavedNoteEdited }
  | { readonly eventName: typeof SAVED_NOTE_PROJECTS_SET; readonly payload: SavedNoteProjectsSet }
  | { readonly eventName: typeof SAVED_NOTE_TAGS_SET; readonly payload: SavedNoteTagsSet }
  | { readonly eventName: typeof SAVED_NOTE_DELETED; readonly payload: SavedNoteDeleted };

export const decodeSavedNoteId = Schema.decodeUnknownSync(SavedNoteId, STRICT_DECODE_OPTIONS);
export const decodeSavedNoteCommand = Schema.decodeUnknownSync(
  SavedNoteCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeSavedNoteListView = Schema.decodeUnknownSync(
  SavedNoteListView,
  STRICT_DECODE_OPTIONS,
);
export const decodeSavedNoteResult = Schema.decodeUnknownSync(
  SavedNoteResult,
  STRICT_DECODE_OPTIONS,
);
