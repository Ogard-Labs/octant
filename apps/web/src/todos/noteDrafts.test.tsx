import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeSavedNoteCommand,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNote,
} from "@octant/contracts/saved-notes";
import { NoteDrafts } from "./noteDrafts";
import type { SavedNoteChangeOutcome } from "./savedNotes";
import { fakeNoteHost, fixtureNote, noteId } from "./savedNotes.test-fixtures";

/** Drafts for one list over a host, as the page connects them. */
function over(host = fakeNoteHost([fixtureNote(1)]), key = crypto.randomUUID()) {
  const drafts = new NoteDrafts(key);
  const change = vi.fn(async (command: unknown): Promise<SavedNoteChangeOutcome> => {
    const result = host.apply(command);
    return result.kind === "todo-refused"
      ? { status: "refused", refusal: result }
      : { status: "saved", view: result };
  });
  drafts.connect(change, true);
  drafts.reconcile(host.view());
  const note = (n = 1) =>
    host.view().notes.find((each) => String(each.id) === noteId(n)) as SavedNote;
  return { drafts, change, host, note, key };
}
const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("saving by itself", () => {
  it("saves ten seconds after the last key", async () => {
    const { drafts, change, host, note } = over();
    drafts.write(noteId(1), { title: "Note 1", text: "a" }, note());
    await vi.advanceTimersByTimeAsync(9_000);
    drafts.write(noteId(1), { title: "Note 1", text: "ab" }, note());
    await vi.advanceTimersByTimeAsync(9_000);
    expect(change).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(change).toHaveBeenCalledTimes(1);
    expect(note().text).toBe("ab");
    drafts.reconcile(host.view());
    expect(drafts.held().size).toBe(0);
  });

  it("saves at once when it is left, and not when nothing was written", async () => {
    const { drafts, change, note } = over();
    drafts.leave(noteId(1));
    drafts.write(noteId(1), { title: "Note 1", text: "left" }, note());
    drafts.leave(noteId(1));
    await settled();
    expect(change).toHaveBeenCalledTimes(1);
    expect(note().text).toBe("left");
  });

  it("sends nothing for words that were taken back", async () => {
    const { drafts, change, note } = over();
    drafts.write(noteId(1), { title: "Note 1", text: "x" }, note());
    drafts.write(noteId(1), { title: "Note 1", text: "The words of 1" }, note());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(change).not.toHaveBeenCalled();
    expect(drafts.held().size).toBe(0);
  });

  it("writes what was typed during a save on top of it", async () => {
    const { drafts, host, note, change } = over();
    drafts.write(noteId(1), { title: "Note 1", text: "one" }, note());
    const saving = drafts.save(noteId(1));
    drafts.write(noteId(1), { title: "Note 1", text: "one two" }, note());
    await saving;
    drafts.reconcile(host.view());
    expect(drafts.held().get(noteId(1))?.elsewhere).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(change).toHaveBeenCalledTimes(2);
    expect(note().text).toBe("one two");
  });
});

describe("a new one", () => {
  it("is never saved while empty, and is gone when it is left", async () => {
    const { drafts, change } = over();
    const id = drafts.begin("note");
    expect(drafts.begin("note")).toBe(id);
    drafts.leave(id);
    await settled();
    expect(change).not.toHaveBeenCalled();
    expect(drafts.held().size).toBe(0);
  });

  it("goes by its first line, with its text whole and its places along", async () => {
    const { drafts, host } = over();
    const id = drafts.begin("note");
    drafts.write(id, { title: "", text: "Buy milk\nand bread" }, undefined);
    drafts.place(id, { tags: ["home"] });
    drafts.leave(id);
    await settled();
    expect(host.view().notes[0]).toMatchObject({
      title: "Buy milk",
      text: "Buy milk\nand bread",
      tags: ["home"],
    });
  });

  it("waits, as a prompt, for its text", async () => {
    const { drafts, change } = over();
    const id = drafts.begin("prompt");
    drafts.write(id, { title: "Only a name", text: "" }, undefined);
    await vi.advanceTimersByTimeAsync(20_000);
    drafts.leave(id);
    expect(change).not.toHaveBeenCalled();
    expect(drafts.held().get(id)?.draft.title).toBe("Only a name");
  });
});

describe("words the host does not have", () => {
  it("stay on this device when a save fails, and go when the person tries again", async () => {
    const { drafts, change, note, key } = over();
    change.mockResolvedValueOnce({ status: "failed", message: "Gone." });
    drafts.write(noteId(1), { title: "Note 1", text: "kept" }, note());
    drafts.leave(noteId(1));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(change).toHaveBeenCalledTimes(1);
    expect(drafts.held().get(noteId(1))?.unsaved).toBe(true);
    // Another window, or this one after a crash, finds them and sends nothing.
    expect(new NoteDrafts(key).held().get(noteId(1))).toMatchObject({
      draft: { text: "kept" },
      unsaved: true,
      written: false,
    });
    await drafts.save(noteId(1));
    expect(note().text).toBe("kept");
  });

  it("are not sent while the host cannot be reached", async () => {
    const { drafts, change, note } = over();
    drafts.connect(change, false);
    drafts.write(noteId(1), { title: "Note 1", text: "offline" }, note());
    drafts.leave(noteId(1));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(change).not.toHaveBeenCalled();
    expect(drafts.held().get(noteId(1))).toMatchObject({ unsaved: true });
  });

  it("stay whole on this device while they are too long to save", async () => {
    const { drafts, change, note, key } = over();
    const text = "x".repeat(SAVED_NOTE_TEXT_MAX_CHARACTERS + 5);
    drafts.write(noteId(1), { title: "Note 1", text }, note());
    drafts.leave(noteId(1));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(change).not.toHaveBeenCalled();
    expect(new NoteDrafts(key).held().get(noteId(1))?.draft.text).toBe(text);
  });

  it("are left out where storage holds something else under the name", () => {
    localStorage.setItem("octant.notes.unsaved.v1:list:x", '{"id":"x","text":4}');
    expect(new NoteDrafts("list").held().size).toBe(0);
  });
});

describe("a note changed on another device meanwhile", () => {
  async function conflicted() {
    const held = over();
    held.drafts.write(noteId(1), { title: "Note 1", text: "mine" }, held.note());
    held.host.apply({
      kind: "edit-saved-note",
      noteId: noteId(1),
      expectedVersion: 1,
      title: "Note 1",
      text: "theirs",
    });
    held.drafts.leave(noteId(1));
    await settled();
    held.drafts.reconcile(held.host.view());
    return held;
  }

  it("is not written over until the person keeps theirs", async () => {
    const { drafts, note } = await conflicted();
    expect(note().text).toBe("theirs");
    expect(drafts.held().get(noteId(1))).toMatchObject({
      elsewhere: "changed",
      draft: { text: "mine" },
    });
    drafts.keepMine(noteId(1));
    await settled();
    expect(note().text).toBe("mine");
  });

  it("shows the other text when it is asked for", async () => {
    const { drafts, note } = await conflicted();
    drafts.drop(noteId(1));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(note().text).toBe("theirs");
  });

  it("keeps mine as a new one where it was deleted, in its Projects and with its tags", async () => {
    const { drafts, host, note } = over(fakeNoteHost([fixtureNote(1, { tags: ["home"] })]));
    drafts.write(noteId(1), { title: "Note 1", text: "mine" }, note());
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    drafts.reconcile(host.view());
    expect(drafts.held().get(noteId(1))?.elsewhere).toBe("deleted");
    const id = drafts.keepMine(noteId(1));
    await settled();
    expect(id).not.toBe(noteId(1));
    expect(host.view().notes).toMatchObject([{ text: "mine", tags: ["home"] }]);
  });

  it("follows a change that left the words alone", () => {
    const { drafts, host, note } = over();
    drafts.write(noteId(1), { title: "Note 1", text: "mine" }, note());
    host.apply(
      decodeSavedNoteCommand({ kind: "set-saved-note-tags", noteId: noteId(1), tags: ["a"] }),
    );
    drafts.reconcile(host.view());
    const held = drafts.held().get(noteId(1));
    expect(held?.elsewhere).toBeUndefined();
    expect(held?.draft.base?.version).toBe(2);
  });
});
