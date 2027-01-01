import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeSavedNoteCommand,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNote,
} from "@octant/contracts/saved-notes";
import { hasLiveComposerDrafts } from "../composer/liveComposerDrafts";
import { NoteDrafts, noteDraftsFor } from "./noteDrafts";
import type { SavedNoteChangeOutcome } from "./savedNotes";
import { fakeNoteHost, fixtureNote, noteId } from "./savedNotes.test-fixtures";

/** Drafts for one list over a host, as the page of one window connects them. */
function over(
  host = fakeNoteHost([fixtureNote(1)]),
  key: string = crypto.randomUUID(),
  drafts = new NoteDrafts(key),
) {
  const change = vi.fn(async (command: unknown): Promise<SavedNoteChangeOutcome> => {
    const result = host.apply(command);
    return result.kind === "todo-refused"
      ? { status: "refused", refusal: result, now: Promise.resolve(host.view()) }
      : { status: "saved", view: result };
  });
  drafts.connect(change, true);
  drafts.reconcile(host.view());
  const note = (n = 1) =>
    host.view().notes.find((each) => String(each.id) === noteId(n)) as SavedNote;
  /** The host does what the next save asks, and this window never hears of it. */
  const loseAnswer = () =>
    change.mockImplementationOnce(async (command) => {
      host.apply(command);
      return { status: "failed", message: "The answer never came." };
    });
  const elsewhere = (id: string) => drafts.held().get(id)?.elsewhere;
  return { drafts, change, host, note, key, loseAnswer, elsewhere };
}
const settled = () => vi.advanceTimersByTimeAsync(0);

/** Tells the windows of this device what storage now holds, as the browser does. */
function storageChanged(key: string, id: string) {
  const name = `octant.notes.unsaved.v1:${key}:${id}`;
  globalThis.dispatchEvent(
    new StorageEvent("storage", { key: name, newValue: localStorage.getItem(name) }),
  );
}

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

describe("a save whose answer was lost", () => {
  it("keeps what was written in a new one after it, as one note with its tags", async () => {
    const { drafts, host, loseAnswer, elsewhere } = over(fakeNoteHost());
    const id = drafts.begin("note");
    drafts.write(id, { title: "", text: "First line" }, undefined);
    loseAnswer();
    await drafts.save(id);
    expect(drafts.held().get(id)?.unsaved).toBe(true);
    drafts.write(id, { title: "", text: "First line\nand everything after it" }, undefined);
    drafts.place(id, { tags: ["home"] });
    drafts.leave(id);
    await settled();
    expect(host.view().notes).toMatchObject([
      { title: "First line", text: "First line\nand everything after it", tags: ["home"] },
    ]);
    expect(elsewhere(id)).toBeUndefined();
  });

  it("is known again in the list, also when that came while the save was out", async () => {
    const { drafts, host, note, change, elsewhere } = over();
    change.mockImplementationOnce(async (command) => {
      host.apply(command);
      drafts.reconcile(host.view());
      return { status: "failed", message: "The answer never came." };
    });
    drafts.write(noteId(1), { title: "Note 1", text: "one" }, note());
    const saving = drafts.save(noteId(1));
    drafts.write(noteId(1), { title: "Note 1", text: "one two" }, note());
    await saving;
    expect(elsewhere(noteId(1))).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(note().text).toBe("one two");
  });

  it("is known again in a window opened later, whatever was lost after it", async () => {
    const first = over();
    first.drafts.write(noteId(1), { title: "Note 1", text: "one" }, first.note());
    first.loseAnswer();
    await first.drafts.save(noteId(1));
    // The host refuses this one, being further on, and that answer is lost too.
    first.drafts.write(noteId(1), { title: "Note 1", text: "one two" }, first.note());
    first.loseAnswer();
    await first.drafts.save(noteId(1));
    expect(first.note().text).toBe("one");
    const later = over(first.host, first.key);
    expect(later.elsewhere(noteId(1))).toBeUndefined();
    await later.drafts.save(noteId(1));
    expect(first.note().text).toBe("one two");
  });

  it("asks nothing when the words were taken back meanwhile", async () => {
    const { drafts, note, loseAnswer } = over();
    drafts.write(noteId(1), { title: "Note 1", text: "wrong" }, note());
    loseAnswer();
    await drafts.save(noteId(1));
    drafts.write(noteId(1), { title: "Note 1", text: "The words of 1" }, note());
    drafts.leave(noteId(1));
    await settled();
    expect(note().text).toBe("The words of 1");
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

  it("are asked about before the window closes when this device cannot store them", async () => {
    const { drafts, change, note } = over(undefined, "full", noteDraftsFor("full"));
    const refused = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full.", "QuotaExceededError");
    });
    change.mockResolvedValueOnce({ status: "failed", message: "Gone." });
    drafts.write(noteId(1), { title: "Note 1", text: "nowhere else" }, note());
    expect(hasLiveComposerDrafts()).toBe(true);
    drafts.leave(noteId(1));
    await settled();
    expect(hasLiveComposerDrafts()).toBe(true);
    await drafts.save(noteId(1));
    expect(note().text).toBe("nowhere else");
    expect(hasLiveComposerDrafts()).toBe(false);
    refused.mockRestore();
  });

  it("are not the spaces a title ends in", async () => {
    const { drafts, host, note, key, elsewhere } = over();
    drafts.write(noteId(1), { title: "Shopping ", text: "Milk" }, note());
    await drafts.save(noteId(1));
    // Still there to go on from, and nothing a later window would find unsaved.
    expect(drafts.held().get(noteId(1))).toMatchObject({
      draft: { title: "Shopping " },
      unsaved: false,
    });
    expect(new NoteDrafts(key).held().size).toBe(0);
    host.apply({
      kind: "edit-saved-note",
      noteId: noteId(1),
      expectedVersion: 2,
      title: "Shopping",
      text: "Milk and bread",
    });
    drafts.reconcile(host.view());
    expect(elsewhere(noteId(1))).toBeUndefined();
    expect(drafts.held().size).toBe(0);
  });

  it("are saved when a text has only a picture, under what it is", async () => {
    const { drafts, host } = over(fakeNoteHost());
    const id = drafts.begin("note");
    drafts.write(id, { title: "", text: "![](https://example.com/plan.png)" }, undefined);
    drafts.leave(id);
    await settled();
    expect(host.view().notes).toMatchObject([{ title: "Note" }]);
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

  it("waits for a choice when it was deleted while the save was out", async () => {
    const { drafts, host, note, elsewhere } = over();
    drafts.write(noteId(1), { title: "Note 1", text: "mine" }, note());
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    await drafts.save(noteId(1));
    expect(elsewhere(noteId(1))).toBe("deleted");
    drafts.keepMine(noteId(1));
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "mine" }]);
  });

  it("does not take a new one for saved that was deleted before it was sent again", async () => {
    const { drafts, host, loseAnswer, elsewhere } = over(fakeNoteHost());
    const id = drafts.begin("note");
    drafts.write(id, { title: "", text: "Once" }, undefined);
    loseAnswer();
    await drafts.save(id);
    host.apply({ kind: "delete-saved-note", noteId: id });
    await drafts.save(id);
    expect(elsewhere(id)).toBe("deleted");
    expect(host.view().notes).toHaveLength(0);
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

describe("two windows on this device", () => {
  it("ask which text stays when both wrote in a new one", async () => {
    const one = over(fakeNoteHost());
    const id = one.drafts.begin("note");
    one.drafts.write(id, { title: "", text: "start" }, undefined);
    const two = over(one.host, one.key);
    one.drafts.write(id, { title: "", text: "start one" }, undefined);
    two.drafts.write(id, { title: "", text: "start two" }, undefined);
    await one.drafts.save(id);
    await two.drafts.save(id);
    expect(one.host.view().notes).toMatchObject([{ text: "start one" }]);
    expect(two.drafts.held().get(id)).toMatchObject({
      draft: { text: "start two" },
      elsewhere: "changed",
    });
    two.drafts.keepMine(id);
    await settled();
    expect(one.host.view().notes).toMatchObject([{ text: "start two" }]);
  });

  it("follow each other while their page is closed, until the words are saved", async () => {
    const one = over();
    const two = over(one.host, one.key);
    one.drafts.write(noteId(1), { title: "Note 1", text: "half" }, one.note());
    storageChanged(one.key, noteId(1));
    one.drafts.write(noteId(1), { title: "Note 1", text: "half and whole" }, one.note());
    storageChanged(one.key, noteId(1));
    expect(two.drafts.held().get(noteId(1))).toMatchObject({
      draft: { text: "half and whole" },
      unsaved: true,
    });
    await one.drafts.save(noteId(1));
    storageChanged(one.key, noteId(1));
    expect(two.drafts.held().size).toBe(0);
  });

  it.each(["saved", "failed"] as const)(
    "goes on with what was written in the other while its save was out, then %s",
    async (end) => {
      const one = over();
      const two = over(one.host, one.key);
      const answer = Promise.withResolvers<void>();
      one.change.mockImplementationOnce(async (command) => {
        await answer.promise;
        if (end === "failed") return { status: "failed", message: "Gone." };
        one.host.apply(command);
        return { status: "saved", view: one.host.view() };
      });
      one.drafts.write(noteId(1), { title: "Note 1", text: "one" }, one.note());
      // The person turns to the other window, which has the words already.
      const saving = one.drafts.save(noteId(1));
      storageChanged(one.key, noteId(1));
      await vi.advanceTimersByTimeAsync(5);
      two.drafts.write(noteId(1), { title: "Note 1", text: "one and two" }, two.note());
      storageChanged(one.key, noteId(1));
      answer.resolve();
      await saving;
      one.drafts.reconcile(one.host.view());
      for (const drafts of [one.drafts, two.drafts, new NoteDrafts(one.key)])
        expect(drafts.held().get(noteId(1))?.draft.text).toBe("one and two");
      expect(one.elsewhere(noteId(1))).toBeUndefined();
      two.drafts.reconcile(one.host.view());
      await two.drafts.save(noteId(1));
      expect(one.note().text).toBe("one and two");
    },
  );
});
