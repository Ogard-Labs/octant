import { decodeSavedNoteListView } from "@octant/contracts/saved-notes";
import { describe, expect, it } from "vitest";
import type { HeldNote } from "./noteDrafts";
import {
  caretAfter,
  mostRecentRow,
  noteRows,
  searchNotes,
  withText,
  wordsToSave,
  wordsToUse,
} from "./savedNoteModel";
import { fixtureNote, NOTE_HOST, noteId, type FixtureNote } from "./savedNotes.test-fixtures";

const listed = (notes: ReadonlyArray<FixtureNote>) =>
  decodeSavedNoteListView({ kind: "saved-note-list", hostId: NOTE_HOST, notes }).notes;
const none: ReadonlyMap<string, HeldNote> = new Map();

describe("the title of a text that has none", () => {
  it("is its first line with words, and the text stays whole", () => {
    expect(wordsToSave("note", { title: " ", text: "\n\n  Buy milk  \nand bread" })).toEqual({
      title: "Buy milk",
      text: "\n\n  Buy milk  \nand bread",
    });
  });

  it("follows the first line while it is only that line, and stays once written", () => {
    expect(withText("note", { title: "Bu", text: "Bu" }, "Buy milk").title).toBe("Buy milk");
    expect(withText("note", { title: "Shopping", text: "Bu" }, "Buy milk").title).toBe("Shopping");
  });
});

describe("what goes into a message", () => {
  it("is a prompt's text, and a note's title over its text", () => {
    const words = { title: "Release", text: "Write the notes." };
    expect(wordsToUse("prompt", words)).toBe("Write the notes.");
    expect(wordsToUse("note", words)).toBe("Release\n\nWrite the notes.");
  });

  it("does not say a note's first line twice", () => {
    expect(wordsToUse("note", { title: "", text: "Buy milk\nand bread" })).toBe(
      "Buy milk\nand bread",
    );
    // A reply's heading, whose marks its name leaves out.
    const reply = { title: "What changed", text: "## What changed\n\nThe test is fixed." };
    expect(wordsToUse("note", reply)).toBe(reply.text);
  });
});

describe("the list", () => {
  it("has notes by last change and prompts by name", () => {
    const notes = listed([
      fixtureNote(3),
      fixtureNote(1),
      fixtureNote(4, { kind: "prompt", title: "Zebra" }),
      fixtureNote(5, { kind: "prompt", title: "apple" }),
    ]);
    expect(noteRows("note", notes, none).map((row) => row.title)).toEqual(["Note 1", "Note 3"]);
    const prompts = noteRows("prompt", notes, none);
    expect(prompts.map((row) => row.title)).toEqual(["apple", "Zebra"]);
    expect(mostRecentRow(prompts)?.title).toBe("Zebra");
  });

  it("does not show a title again as the first words", () => {
    const [row] = noteRows(
      "note",
      listed([fixtureNote(1, { title: "Buy milk", text: "Buy milk\nand   bread" })]),
      none,
    );
    expect(row?.words).toBe("and bread");
    const [reply] = noteRows(
      "note",
      listed([
        fixtureNote(1, { title: "What changed", text: "## What changed\n\n- The **test** holds." }),
      ]),
      none,
    );
    expect(reply?.words).toBe("The test holds.");
  });

  it("is searched in titles, texts and tags", () => {
    const notes = listed([
      fixtureNote(1, { title: "Harbour" }),
      fixtureNote(2, { text: "By the harbour wall" }),
      fixtureNote(3, { tags: ["harbour"] }),
      fixtureNote(4),
    ]);
    expect([...(searchNotes("HARB", notes, none) ?? [])]).toEqual([
      noteId(1),
      noteId(2),
      noteId(3),
    ]);
    expect(searchNotes("  ", notes, none)).toBeUndefined();
  });
});

describe("the caret, once other words were stored", () => {
  it("stays by the words it stood at", () => {
    const before = "key hunter2 is old";
    const after = "key [hidden] is old";
    expect(caretAfter(before, after, 2)).toBe(2);
    expect(caretAfter(before, after, before.length)).toBe(after.length);
    expect(caretAfter(before, after, 7)).toBe("key [hidden]".length);
  });
});
