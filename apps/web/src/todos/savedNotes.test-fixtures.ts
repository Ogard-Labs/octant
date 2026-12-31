import type { SavedNoteClient } from "@octant/client-runtime/saved-note-client";
import {
  decodeSavedNoteCommand,
  decodeSavedNoteListView,
  type SavedNoteCommand,
  type SavedNoteListView,
  type SavedNoteResult,
} from "@octant/contracts/saved-notes";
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

/** A list host that keeps notes as the contract says, and hides one secret word. */
export function fakeNoteHost(first: ReadonlyArray<FixtureNote> = []) {
  let notes = [...first];
  const view = (): SavedNoteListView =>
    decodeSavedNoteListView({ kind: "saved-note-list", hostId: NOTE_HOST, notes });
  const kept = (text: string) => text.replaceAll("hunter2", "[hidden]");
  const apply = (input: unknown): SavedNoteResult => {
    const command = decodeSavedNoteCommand(input);
    const id = String(command.noteId);
    const now = new Date().toISOString();
    const at = notes.findIndex((note) => note.id === id);
    const note = notes[at];
    if (command.kind === "add-saved-note") {
      if (note === undefined)
        notes = [
          fixtureNote(0, {
            id,
            kind: command.noteKind,
            title: kept(command.title),
            text: kept(command.text),
            projects: (command.projects ?? []).map((link) => ({
              hostId: String(link.hostId),
              projectId: String(link.projectId),
              name: link.name,
            })),
            tags: command.tags ?? [],
            createdAt: now,
            updatedAt: now,
          }),
          ...notes,
        ];
      return view();
    }
    if (note === undefined)
      return { kind: "todo-refused", reason: "not-found", message: "That note was removed." };
    if (command.kind === "delete-saved-note") {
      notes = notes.filter((each) => each.id !== id);
      return view();
    }
    if (command.kind === "edit-saved-note" && command.expectedVersion !== note.version)
      return {
        kind: "todo-refused",
        reason: "changed-elsewhere",
        message: "That note was changed on another device.",
      };
    const next: FixtureNote = {
      ...note,
      version: note.version + 1,
      updatedAt: now,
      ...(command.kind === "edit-saved-note"
        ? { title: kept(command.title), text: kept(command.text) }
        : command.kind === "set-saved-note-tags"
          ? { tags: command.tags }
          : {
              projects: command.projects.map((link) => ({
                hostId: String(link.hostId),
                projectId: String(link.projectId),
                name: link.name,
              })),
            }),
    };
    notes = [next, ...notes.filter((each) => each.id !== id)];
    return view();
  };
  const change = vi.fn(async (command: SavedNoteCommand) => apply(command));
  const client: SavedNoteClient = { read: vi.fn(async () => view()), change };
  return { client, change, apply, view };
}
