import type { SavedNoteClient } from "@octant/client-runtime/saved-note-client";
import { decodeUtcTimestamp } from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  decodeSavedNoteCommand,
  decodeSavedNoteListView,
  type SavedNoteCommand,
  type SavedNoteListView,
  type SavedNoteResult,
} from "@octant/contracts/saved-notes";
import {
  applySavedNoteEvent,
  decideSavedNoteCommand,
  savedNotesInOrder,
  type SavedNoteRecord,
} from "@octant/domain/saved-note-policy";
import { vi } from "vitest";

export const NOTE_HOST = "11111111-1111-4111-8111-111111111111";

export const noteId = (n: number) =>
  `00000000-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`;

export interface FixtureNote {
  readonly id: string;
  readonly kind: "note" | "prompt";
  readonly title: string;
  readonly text: string;
  readonly projects: ReadonlyArray<{ hostId: string; projectId: string; name: string }>;
  readonly tags: ReadonlyArray<string>;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function fixtureNote(n: number, note: Partial<FixtureNote> = {}): FixtureNote {
  const updatedAt = new Date(Date.UTC(2026, 10, 14, 10, 0) - n * 3_600_000).toISOString();
  return {
    id: noteId(n),
    kind: "note",
    title: `Note ${String(n)}`,
    text: `The words of ${String(n)}`,
    projects: [],
    tags: [],
    version: 1,
    createdAt: updatedAt,
    updatedAt,
    ...note,
  };
}

/** A list host under the rules of a real one, which also hides one secret word. */
export function fakeNoteHost(first: ReadonlyArray<FixtureNote> = []) {
  const view = (): SavedNoteListView => {
    const all = savedNotesInOrder([...notes.values()].map((record) => record.note));
    return { kind: "saved-note-list", hostId: decodeStableHostId(NOTE_HOST), notes: all };
  };
  const { notes: given } = decodeSavedNoteListView({
    kind: "saved-note-list",
    hostId: NOTE_HOST,
    notes: first,
  });
  const notes = new Map(
    given.map((note): [string, SavedNoteRecord] => [
      String(note.id),
      { note, textVersion: note.version },
    ]),
  );
  const deleted = new Set<string>();
  const apply = (input: unknown): SavedNoteResult => {
    const hidden: unknown = JSON.parse(JSON.stringify(input).replaceAll("hunter2", "[hidden]"));
    const command = decodeSavedNoteCommand(hidden);
    const decision = decideSavedNoteCommand({ notes, deleted }, command);
    if (decision.kind === "refused")
      return { kind: "todo-refused", reason: decision.reason, message: decision.message };
    if (decision.kind === "append") {
      const id = String(decision.noteId);
      const next = applySavedNoteEvent(notes.get(id), decision.event, {
        version: decision.expectedVersion + 1,
        occurredAt: decodeUtcTimestamp(new Date().toISOString()),
      });
      if (next !== undefined) notes.set(id, next);
      else {
        notes.delete(id);
        deleted.add(id);
      }
    }
    return view();
  };
  const change = vi.fn(async (command: SavedNoteCommand) => apply(command));
  const client: SavedNoteClient = { read: vi.fn(async () => view()), change };
  return { client, change, apply, view };
}
