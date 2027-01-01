import { decodeUtcTimestamp } from "@octant/contracts";
import {
  SAVED_NOTE_LIST_MAX,
  SAVED_NOTE_LIST_MAX_CHARACTERS,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  decodeSavedNoteCommand,
} from "@octant/contracts/saved-notes";
import { describe, expect, it } from "vitest";
import {
  applySavedNoteEvent,
  decideSavedNoteCommand,
  savedNotesInOrder,
  type SavedNoteListState,
  type SavedNoteRecord,
} from "./savedNotePolicy";

const HOST = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";

function id(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/** A small list host whose clock moves a second for each event it keeps. */
function list() {
  const notes = new Map<string, SavedNoteRecord>();
  const deleted = new Set<string>();
  const state: SavedNoteListState = { notes, deleted };
  let clock = Date.parse("2026-12-31T10:00:00.000Z");
  const run = (input: Record<string, unknown>) => {
    const decision = decideSavedNoteCommand(state, decodeSavedNoteCommand(input));
    if (decision.kind === "append") {
      const key = String(decision.noteId);
      expect(decision.expectedVersion).toBe(notes.get(key)?.note.version ?? 0);
      clock += 1_000;
      const next = applySavedNoteEvent(notes.get(key), decision.event, {
        version: decision.expectedVersion + 1,
        occurredAt: decodeUtcTimestamp(new Date(clock).toISOString()),
      });
      if (next === undefined) {
        notes.delete(key);
        deleted.add(key);
      } else notes.set(key, next);
    }
    return decision;
  };
  const add = (n: number, noteKind: "note" | "prompt", title: string, text = "") =>
    run({ kind: "add-saved-note", noteId: id(n), noteKind, title, text });
  const edit = (n: number, expectedVersion: number, title: string, text: string) =>
    run({ kind: "edit-saved-note", noteId: id(n), expectedVersion, title, text });
  const titles = () =>
    savedNotesInOrder([...notes.values()].map((r) => r.note)).map((n) => n.title);
  const get = (n: number) => notes.get(id(n))?.note;
  return { run, add, edit, titles, get, notes };
}

describe("note and prompt decisions", () => {
  it("lists the most recently changed first, and by id when two changed at once", () => {
    const l = list();
    l.add(1, "note", "First");
    l.add(2, "note", "Second");
    expect(l.titles()).toEqual(["Second", "First"]);
    l.run({ kind: "set-saved-note-tags", noteId: id(1), tags: ["home"] });
    expect(l.titles()).toEqual(["First", "Second"]);

    const [first, second] = [l.get(1), l.get(2)];
    if (first === undefined || second === undefined) throw new Error("missing note");
    const together = { ...second, updatedAt: first.updatedAt };
    expect(savedNotesInOrder([together, first]).map((note) => note.title)).toEqual([
      "First",
      "Second",
    ]);
  });

  it("adds a resent draft once, says when it has other words, and never brings a deleted one back", () => {
    const l = list();
    l.add(1, "prompt", "Review", "Review this change.");
    expect(l.add(1, "prompt", "Review", "Review this change.").kind).toBe("unchanged");
    // Its answer was lost and the person wrote on: silence would drop what is new.
    expect(l.add(1, "prompt", "Review", "Review this change. Then test it.")).toMatchObject({
      kind: "refused",
      reason: "changed-elsewhere",
    });
    expect(l.get(1)?.text).toBe("Review this change.");
    l.run({ kind: "delete-saved-note", noteId: id(1) });
    expect(l.add(1, "prompt", "Review", "Review this change.")).toMatchObject({
      kind: "refused",
      reason: "not-found",
      message: "That note or prompt was deleted.",
    });
    expect(l.titles()).toEqual([]);
  });

  it("keeps one deleted whose first save comes after that", () => {
    const l = list();
    const gone = { kind: "delete-saved-note", noteId: id(1) } as const;
    expect(l.run(gone).kind).toBe("append");
    expect(l.add(1, "note", "Late")).toMatchObject({ kind: "refused", reason: "not-found" });
    expect(l.run(gone)).toMatchObject({ kind: "refused", reason: "not-found" });
    expect(l.titles()).toEqual([]);
  });

  it("takes a resent edit whose words are there already", () => {
    const l = list();
    l.add(1, "note", "Draft", "One");
    l.edit(1, 1, "Draft", "Two");
    expect(l.edit(1, 1, "Draft", "Two").kind).toBe("unchanged");
    expect(l.edit(1, 1, "Draft", "Two and more")).toMatchObject({ reason: "changed-elsewhere" });
  });

  it("refuses an edit made on text that changed after it, but not after a tag or Project was set", () => {
    const l = list();
    l.add(1, "note", "Draft", "One");
    l.run({ kind: "set-saved-note-tags", noteId: id(1), tags: ["home"] });
    l.run({
      kind: "set-saved-note-projects",
      noteId: id(1),
      projects: [{ hostId: HOST, projectId: PROJECT, name: "Atlas" }],
    });
    expect(l.edit(1, 1, "Phone", "Two").kind).toBe("append");
    expect(l.edit(1, 1, "Laptop", "Three")).toMatchObject({
      kind: "refused",
      reason: "changed-elsewhere",
      message: "This note was changed on another device. Check the new text, then edit again.",
    });
    expect(l.get(1)).toMatchObject({ title: "Phone", text: "Two", tags: ["home"] });
    expect(l.edit(1, 99, "Laptop", "Three")).toMatchObject({ reason: "malformed" });
  });

  it("wants a prompt's text when it is added and when it is edited, while a note may be only its title", () => {
    const l = list();
    const needsText = {
      kind: "refused",
      reason: "malformed",
      message: "A prompt needs its text.",
    };
    expect(l.add(1, "prompt", "Empty")).toMatchObject(needsText);
    expect(l.add(1, "prompt", "Spaces", " \n\t ")).toMatchObject(needsText);
    l.add(1, "prompt", "Review", "Review this change.");
    expect(l.edit(1, 1, "Review", "  ")).toMatchObject(needsText);
    expect(l.get(1)?.text).toBe("Review this change.");
    expect(l.add(2, "note", "Only a title").kind).toBe("append");
    expect(l.edit(2, 1, "Still only a title", "").kind).toBe("append");
  });

  it("appends nothing for a change that changes nothing, and refuses one to a note it does not hold", () => {
    const l = list();
    l.add(1, "note", "Same", "Text");
    expect(l.edit(1, 1, "Same", "Text").kind).toBe("unchanged");
    expect(l.run({ kind: "set-saved-note-tags", noteId: id(1), tags: [] }).kind).toBe("unchanged");
    expect(l.run({ kind: "set-saved-note-projects", noteId: id(1), projects: [] }).kind).toBe(
      "unchanged",
    );
    expect(l.run({ kind: "set-saved-note-tags", noteId: id(9), tags: ["home"] })).toMatchObject({
      kind: "refused",
      reason: "not-found",
    });
  });

  it("replaces secret shapes in the title, text, tags and Project names, and clips to each bound", () => {
    const l = list();
    // An access-key id's shape, built here so no key-shaped text sits in the source.
    const key = `AKIA${"Q".repeat(16)}`;
    const text = `${"a".repeat(SAVED_NOTE_TEXT_MAX_CHARACTERS - key.length - 1)} ${key}`;
    l.run({
      kind: "add-saved-note",
      noteId: id(1),
      noteKind: "prompt",
      title: `Rotate ${key}`,
      text,
      tags: [key, key],
      projects: [{ hostId: HOST, projectId: PROJECT, name: `Vault ${key}` }],
    });
    expect(JSON.stringify(l.get(1))).not.toContain(key);
    expect(l.get(1)?.text.length).toBeLessThanOrEqual(SAVED_NOTE_TEXT_MAX_CHARACTERS);
    expect(l.get(1)?.tags).toHaveLength(1);
    l.edit(1, 1, `Again ${key}`, `Use ${key}`);
    expect(l.get(1)?.title).toMatch(/^Again /);
    expect(JSON.stringify(l.get(1))).not.toContain(key);
  });

  it("refuses one more note or prompt than the list holds", () => {
    const l = list();
    for (let n = 1; n <= SAVED_NOTE_LIST_MAX; n += 1) l.add(n, "note", `Note ${String(n)}`);
    expect(l.add(SAVED_NOTE_LIST_MAX + 1, "note", "One more")).toMatchObject({
      kind: "refused",
      reason: "list-full",
      message: "The list holds 1000 notes and prompts. Delete some to add more.",
    });
    l.run({ kind: "delete-saved-note", noteId: id(1) });
    expect(l.add(SAVED_NOTE_LIST_MAX + 1, "note", "One more").kind).toBe("append");
  });

  it("refuses more text than the list keeps, when adding and when editing, but lets a full list be shortened", () => {
    const l = list();
    const full = "a".repeat(SAVED_NOTE_TEXT_MAX_CHARACTERS);
    const count = SAVED_NOTE_LIST_MAX_CHARACTERS / SAVED_NOTE_TEXT_MAX_CHARACTERS;
    for (let n = 1; n < count; n += 1) l.add(n, "note", `Note ${String(n)}`, full);
    l.add(count, "note", "Last", full.slice(1));
    const refusal = {
      kind: "refused",
      reason: "list-full",
      message:
        "Your notes and prompts hold as much text as the list can keep. Delete some, or shorten this one.",
    };
    expect(l.add(count + 1, "note", "Too much", "ab")).toMatchObject(refusal);
    expect(l.edit(count, 1, "Last", full).kind).toBe("append");
    expect(l.add(count + 1, "note", "Only a title").kind).toBe("append");
    expect(l.edit(count + 1, 1, "Longer", "a")).toMatchObject(refusal);
    expect(l.edit(count, 2, "Last", "short").kind).toBe("append");
    expect(l.edit(count + 1, 1, "Longer", "a").kind).toBe("append");
  });
});
