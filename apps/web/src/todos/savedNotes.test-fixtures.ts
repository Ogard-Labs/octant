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
import type { NoteWindow } from "./storedNoteDrafts";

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
  // Nothing that comes from a host is the same object twice.
  const change = vi.fn(async (command: SavedNoteCommand) => structuredClone(apply(command)));
  const client: SavedNoteClient = { read: vi.fn(async () => structuredClone(view())), change };
  return { client, change, apply, view };
}

/**
 * The storage of one device as its windows really share it. A window sees what
 * another wrote only once it is told, and not past a write of its own that is
 * still on its way, which comes after it.
 */
export function fakeDevice() {
  interface Write {
    readonly by: number;
    readonly key: string;
    readonly newValue: string | null;
  }
  const kept = new Map<string, string>();
  const windows: Array<(write: Write) => void> = [];
  const told: Array<Array<Write>> = [];
  const put = (into: Map<string, string>, { key, newValue }: Write) =>
    newValue === null ? into.delete(key) : into.set(key, newValue);
  /** Opens one more, which finds what is stored by then. */
  const open = (): NoteWindow => {
    const by = windows.length;
    const seen = new Map(kept);
    const listeners: Array<(event: StorageEvent) => void> = [];
    const own: Array<string> = [];
    told.push([]);
    windows.push((write) => {
      if (write.by === by) return void own.splice(own.indexOf(write.key), 1);
      if (!own.includes(write.key)) put(seen, write);
      for (const listen of listeners) listen(new StorageEvent("storage", write));
    });
    const change = (key: string, newValue: string | null) => {
      if ((seen.get(key) ?? null) === newValue) return;
      const write = { by, key, newValue };
      own.push(key);
      put(seen, write);
      put(kept, write);
      for (const each of told) each.push(write);
    };
    return {
      addEventListener: (_type, listener) => void listeners.push(listener),
      localStorage: {
        get length() {
          return seen.size;
        },
        key: (at) => [...seen.keys()][at] ?? null,
        getItem: (key) => seen.get(key) ?? null,
        setItem: change,
        removeItem: (key) => change(key, null),
      },
    };
  };
  /** Tells each window what was written, also what it writes on hearing it. */
  const tell = () => {
    for (let round = 0; told.some((each) => each.length > 0); round += 1) {
      if (round > 100) throw new Error("The windows answer each other without end.");
      told.forEach((each, at) => {
        const write = each.shift();
        if (write !== undefined) windows[at]?.(write);
      });
    }
  };
  return { open, tell };
}
