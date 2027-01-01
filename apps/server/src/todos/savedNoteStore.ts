import type { EventActor, EventEnvelope, UtcTimestamp } from "@octant/contracts";
import {
  SAVED_NOTE_AGGREGATE_TYPE,
  SAVED_NOTE_CREATED,
  SAVED_NOTE_DELETED,
  SAVED_NOTE_EDITED,
  SAVED_NOTE_PROJECTS_SET,
  SAVED_NOTE_TAGS_SET,
  SavedNoteCreated,
  SavedNoteDeleted,
  SavedNoteEdited,
  SavedNoteProjectsSet,
  SavedNoteTagsSet,
  decodeSavedNoteResult,
  type SavedNoteCommand,
  type SavedNoteEvent,
  type SavedNoteKind,
  type SavedNoteListView,
  type SavedNoteResult,
} from "@octant/contracts/saved-notes";
import {
  applySavedNoteEvent,
  decideSavedNoteCommand,
  savedNotesInOrder,
  type SavedNoteRecord,
} from "@octant/domain/saved-note-policy";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";
import type { TodoStoreDependencies } from "./todoStore";

const decodeCreated = Schema.decodeUnknownSync(SavedNoteCreated);
const decodeEdited = Schema.decodeUnknownSync(SavedNoteEdited);
const decodeProjectsSet = Schema.decodeUnknownSync(SavedNoteProjectsSet);
const decodeTagsSet = Schema.decodeUnknownSync(SavedNoteTagsSet);
const decodeDeleted = Schema.decodeUnknownSync(SavedNoteDeleted);

export function registerSavedNoteEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(SAVED_NOTE_CREATED, 1, SavedNoteCreated)
    .register(SAVED_NOTE_EDITED, 1, SavedNoteEdited)
    .register(SAVED_NOTE_PROJECTS_SET, 1, SavedNoteProjectsSet)
    .register(SAVED_NOTE_TAGS_SET, 1, SavedNoteTagsSet)
    .register(SAVED_NOTE_DELETED, 1, SavedNoteDeleted);
}

/** A journaled row read back as the event it holds; undefined for another kind of row. */
function savedNoteEventOf(
  envelope: Pick<EventEnvelope, "eventName" | "payload">,
): SavedNoteEvent | undefined {
  const { eventName, payload } = envelope;
  switch (eventName) {
    case SAVED_NOTE_CREATED:
      return { eventName: SAVED_NOTE_CREATED, payload: decodeCreated(payload) };
    case SAVED_NOTE_EDITED:
      return { eventName: SAVED_NOTE_EDITED, payload: decodeEdited(payload) };
    case SAVED_NOTE_PROJECTS_SET:
      return { eventName: SAVED_NOTE_PROJECTS_SET, payload: decodeProjectsSet(payload) };
    case SAVED_NOTE_TAGS_SET:
      return { eventName: SAVED_NOTE_TAGS_SET, payload: decodeTagsSet(payload) };
    case SAVED_NOTE_DELETED:
      return { eventName: SAVED_NOTE_DELETED, payload: decodeDeleted(payload) };
    default:
      return undefined;
  }
}

/**
 * The notes and prompts beside the to-dos on this host. `TodoStore` owns it
 * and decides whether this host keeps the list at all; nothing else reads or
 * changes it. As with to-dos, each one is its own aggregate and the list is
 * rebuilt from the journal at start.
 */
export class SavedNoteStore {
  readonly #dependencies: TodoStoreDependencies;
  readonly #notes = new Map<string, SavedNoteRecord>();
  readonly #deleted = new Set<string>();

  constructor(dependencies: TodoStoreDependencies) {
    this.#dependencies = dependencies;
  }

  reset(): void {
    this.#notes.clear();
    this.#deleted.clear();
  }

  reload(): void {
    this.reset();
    for (const envelope of replayAggregateTypesInOrder(this.#dependencies.journal, [
      SAVED_NOTE_AGGREGATE_TYPE,
    ])) {
      const event = savedNoteEventOf(envelope);
      if (event === undefined) continue;
      this.#apply(event, {
        version: envelope.aggregateVersion,
        occurredAt: envelope.occurredAt,
      });
    }
  }

  holds(kind: SavedNoteKind): boolean {
    for (const { note } of this.#notes.values()) if (note.kind === kind) return true;
    return false;
  }

  view(): SavedNoteListView {
    return {
      kind: "saved-note-list",
      hostId: this.#dependencies.hostId(),
      notes: savedNotesInOrder([...this.#notes.values()].map((record) => record.note)),
    };
  }

  change(command: SavedNoteCommand, actor: EventActor): SavedNoteResult {
    const decision = decideSavedNoteCommand(
      { notes: this.#notes, deleted: this.#deleted },
      command,
    );
    if (decision.kind === "refused") {
      return decodeSavedNoteResult({
        kind: "todo-refused",
        reason: decision.reason,
        message: decision.message,
      });
    }
    if (decision.kind === "append") {
      const { noteId, expectedVersion, event } = decision;
      const occurredAt = this.#dependencies.clock();
      const appended = this.#dependencies.journal.append({
        aggregate: { aggregateType: SAVED_NOTE_AGGREGATE_TYPE, aggregateId: String(noteId) },
        expectedVersion,
        events: [
          {
            eventId: this.#dependencies.uuid(),
            eventName: event.eventName,
            eventVersion: 1,
            correlationId: this.#dependencies.uuid(),
            actor,
            occurredAt,
            payload: event.payload,
          },
        ],
      });
      this.#apply(event, { version: appended.aggregateVersion, occurredAt });
    }
    return this.view();
  }

  #apply(
    event: SavedNoteEvent,
    committed: { readonly version: number; readonly occurredAt: UtcTimestamp },
  ): void {
    const id = String(event.payload.noteId);
    const next = applySavedNoteEvent(this.#notes.get(id), event, committed);
    if (next === undefined) {
      this.#notes.delete(id);
      if (event.eventName === SAVED_NOTE_DELETED) this.#deleted.add(id);
      return;
    }
    this.#notes.set(id, next);
  }
}
