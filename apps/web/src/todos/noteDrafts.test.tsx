import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeSavedNoteCommand,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNote,
} from "@octant/contracts/saved-notes";
import { confirmFilesClose, filesClosePromptSnapshot } from "../checkout/filesCloseGuard";
import { NoteDrafts, noteDraftsFor } from "./noteDrafts";
import type { SavedNoteChangeOutcome } from "./savedNotes";
import {
  fakeDevice,
  fakeNoteHost,
  fixtureNote,
  NOTE_HOST,
  noteId,
} from "./savedNotes.test-fixtures";

/** Drafts for one list over a host, as the page of one window connects them. */
function over(
  host = fakeNoteHost([fixtureNote(1)]),
  device = fakeDevice(),
  drafts = new NoteDrafts("list", device.open()),
) {
  const change = vi.fn(async (command: unknown): Promise<SavedNoteChangeOutcome> => {
    const result = host.apply(command);
    return result.kind === "todo-refused"
      ? { status: "refused", refusal: result, now: Promise.resolve(host.view()) }
      : { status: "saved", view: result };
  });
  drafts.connect(change, true);
  let list = host.view();
  /** The window reads the list again. */
  const read = () => {
    list = host.view();
    drafts.reconcile(list);
  };
  read();
  const note = (n = 1) =>
    host.view().notes.find((each) => String(each.id) === noteId(n)) as SavedNote;
  /** What its page shows of one, and typing in it there. */
  const shown = (id = noteId(1)) =>
    drafts.held().get(id)?.draft ?? list.notes.find((each) => String(each.id) === id);
  const type = (text: string, id = noteId(1)) =>
    drafts.write(
      id,
      { title: shown(id)?.title ?? "", text },
      list.notes.find((each) => String(each.id) === id),
    );
  /** The host does what the next save asks, and this window never hears of it. */
  const loseAnswer = () =>
    change.mockImplementationOnce(async (command) => {
      host.apply(command);
      return { status: "failed", message: "The answer never came." };
    });
  /** The next save is answered only once the returned is called; `end` says how. */
  const holdAnswer = (end: "saved" | "failed" = "saved") => {
    const answer = Promise.withResolvers<void>();
    change.mockImplementationOnce(async (command) => {
      const result = end === "saved" ? host.apply(command) : undefined;
      await answer.promise;
      if (result === undefined) return { status: "failed", message: "Gone." };
      return result.kind === "todo-refused"
        ? { status: "refused", refusal: result, now: Promise.resolve(host.view()) }
        : { status: "saved", view: result };
    });
    return async () => {
      answer.resolve();
      await settled();
    };
  };
  const elsewhere = (id = noteId(1)) => drafts.held().get(id)?.elsewhere;
  return {
    drafts,
    change,
    host,
    note,
    device,
    loseAnswer,
    holdAnswer,
    elsewhere,
    read,
    shown,
    type,
  };
}
const settled = () => vi.advanceTimersByTimeAsync(0);
/** What a window opened now finds on this device. */
const reopened = (device: ReturnType<typeof fakeDevice>) =>
  new NoteDrafts("list", device.open()).held();

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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
    const later = over(first.host, first.device);
    expect(later.elsewhere(noteId(1))).toBeUndefined();
    await later.drafts.save(noteId(1));
    expect(first.note().text).toBe("one two");
  });

  it("is known again however many came to nothing before and after it", async () => {
    const { drafts, change, type, loseAnswer, read, elsewhere, note } = over();
    for (const [at, text] of ["a", "ab", "abc", "abcd", "abcde", "abcdef", "abcdefg"].entries()) {
      type(text);
      if (at === 1) loseAnswer();
      else change.mockResolvedValueOnce({ status: "failed", message: "Gone." });
      await drafts.save(noteId(1));
    }
    read();
    expect(elsewhere()).toBeUndefined();
    await drafts.save(noteId(1));
    expect(note().text).toBe("abcdefg");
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
    const { drafts, change, note, device } = over();
    change.mockResolvedValueOnce({ status: "failed", message: "Gone." });
    drafts.write(noteId(1), { title: "Note 1", text: "kept" }, note());
    drafts.leave(noteId(1));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(change).toHaveBeenCalledTimes(1);
    expect(drafts.held().get(noteId(1))?.unsaved).toBe(true);
    // Another window, or this one after a crash, finds them and sends nothing.
    expect(reopened(device).get(noteId(1))).toMatchObject({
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
    const { drafts, change, note, device } = over();
    const text = "x".repeat(SAVED_NOTE_TEXT_MAX_CHARACTERS + 5);
    drafts.write(noteId(1), { title: "Note 1", text }, note());
    drafts.leave(noteId(1));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(change).not.toHaveBeenCalled();
    expect(reopened(device).get(noteId(1))?.draft.text).toBe(text);
  });

  it("are asked about before the window closes when this device cannot store them", async () => {
    const list = crypto.randomUUID();
    const { change, note, type, drafts } = over(undefined, undefined, noteDraftsFor(list));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full.", "QuotaExceededError");
    });
    const closes = () => {
      const leaving = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(leaving);
      return !leaving.defaultPrevented;
    };
    expect(closes()).toBe(true);
    type("nowhere else");
    expect(closes()).toBe(false);

    const cancelled = confirmFilesClose();
    expect(filesClosePromptSnapshot()?.name).toBe("Note 1");
    filesClosePromptSnapshot()?.answer("cancel");
    expect(await cancelled).toBe(false);

    // The host is away the first time.
    change.mockResolvedValueOnce({ status: "failed", message: "Gone." });
    const saved = confirmFilesClose();
    filesClosePromptSnapshot()?.answer("save");
    await settled();
    expect(filesClosePromptSnapshot()?.failure).toMatch(/could not be saved/);
    filesClosePromptSnapshot()?.answer("save");
    expect(await saved).toBe(true);
    expect(note().text).toBe("nowhere else");
    expect(closes()).toBe(true);

    drafts.reconcile(over().host.view());
    type("not worth it");
    const dropped = confirmFilesClose();
    filesClosePromptSnapshot()?.answer("discard");
    expect(await dropped).toBe(true);
    expect(drafts.held().size).toBe(0);
  });

  it("are not the spaces a title ends in", async () => {
    const { drafts, host, note, device, elsewhere } = over();
    drafts.write(noteId(1), { title: "Shopping ", text: "Milk" }, note());
    await drafts.save(noteId(1));
    // Still there to go on from, and nothing a later window would find unsaved.
    expect(drafts.held().get(noteId(1))).toMatchObject({
      draft: { title: "Shopping " },
      unsaved: false,
    });
    expect(reopened(device).size).toBe(0);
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
    const device = fakeDevice();
    device.open().localStorage.setItem("octant.notes.unsaved.v1:list:x", '{"id":"x","text":4}');
    expect(reopened(device).size).toBe(0);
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

describe("a new one the person threw away", () => {
  it("goes from the host too when it was emptied while its first save was out", async () => {
    const { drafts, host, holdAnswer, type } = over(fakeNoteHost());
    const id = drafts.begin("note");
    type("F", id);
    const answer = holdAnswer();
    void drafts.save(id);
    type("", id);
    drafts.leave(id);
    await answer();
    expect(host.view().notes).toHaveLength(0);
  });
});

describe("where one belongs, after an answer that was lost", () => {
  it.each(["nothing", "a Project"])(
    "is what another device made it, with %s chosen here since",
    async (chosen) => {
      const project = { hostId: NOTE_HOST, projectId: noteId(8), name: "Storefront" };
      const host = fakeNoteHost([fixtureNote(9, { projects: [project] })]);
      const { drafts, loseAnswer, read, type, note } = over(host);
      const id = drafts.begin("note");
      type("First", id);
      loseAnswer();
      await drafts.save(id);
      host.apply({ kind: "set-saved-note-tags", noteId: id, tags: ["phone"] });
      if (chosen === "a Project") drafts.place(id, { projects: note(9).projects });
      read();
      await settled();
      expect(host.view().notes.find((each) => String(each.id) === id)).toMatchObject({
        projects: chosen === "a Project" ? [project] : [],
        tags: ["phone"],
      });
    },
  );
});

describe("two windows on this device", () => {
  /** Both on one list, each told at once what the other writes. */
  function two(host = fakeNoteHost([fixtureNote(1)])) {
    const device = fakeDevice();
    const [one, other] = [over(host, device), over(host, device)];
    /** The same words in both, in storage, and nothing to ask. */
    const agree = (text: string) => {
      device.tell();
      for (const held of [one.drafts.held(), other.drafts.held(), reopened(device)])
        expect(held.get(noteId(1))).toMatchObject({ draft: { text }, unstored: false });
      for (const window of [one, other]) expect(window.elsewhere()).toBeUndefined();
    };
    return { one, other, device, host, agree };
  }

  it("show each key of the other, and its saved words until their own list has them", async () => {
    const { one, other, device, agree } = two();
    one.type("half");
    agree("half");
    one.type("half and whole");
    agree("half and whole");
    await one.drafts.save(noteId(1));
    device.tell();
    // Not the old words for a moment, and nothing more to save.
    expect(other.shown()?.text).toBe("half and whole");
    expect(other.drafts.held().get(noteId(1))).toMatchObject({ unsaved: false, kept: true });
    other.read();
    expect(other.drafts.held().size).toBe(0);
    expect(reopened(device).size).toBe(0);
  });

  it("call what the other writes unsaved only once it is left there", async () => {
    const { one, other, device } = two();
    const unsaved = () => other.drafts.held().get(noteId(1))?.unsaved;
    one.type("half");
    device.tell();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(unsaved()).toBe(false);
    one.type("half and whole");
    device.tell();
    // The window it was written in cannot reach the host.
    one.drafts.connect(one.change, false);
    await vi.advanceTimersByTimeAsync(14_000);
    expect(unsaved()).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(unsaved()).toBe(true);
    await other.drafts.save(noteId(1));
    expect(other.note().text).toBe("half and whole");
  });

  it("let go together of what one of them drops", () => {
    const { one, other, device } = two();
    one.type("not this");
    device.tell();
    other.drafts.drop(noteId(1));
    device.tell();
    for (const window of [one, other]) expect(window.drafts.held().size).toBe(0);
    expect(reopened(device).size).toBe(0);
  });

  it.each(["saved", "failed"] as const)(
    "keep what was written in the other while a save was out that %s",
    async (end) => {
      const { one, other, device, host, agree } = two();
      one.type("one");
      const answer = one.holdAnswer(end);
      void one.drafts.save(noteId(1));
      one.type("one more");
      device.tell();
      other.drafts.connect(other.change, false);
      // By a clock that was set back meanwhile, these are the older words.
      vi.setSystemTime(Date.now() - 60_000);
      other.type("one more and two");
      device.tell();
      await answer();
      agree("one more and two");
      one.read();
      other.read();
      agree("one more and two");
      other.drafts.connect(other.change, true);
      await other.drafts.save(noteId(1));
      expect(host.view().notes).toMatchObject([{ text: "one more and two" }]);
    },
  );

  it("go on from the last words written, also while a choice waits", async () => {
    const { one, other, device, host } = two();
    one.type("mine");
    host.apply({
      kind: "edit-saved-note",
      noteId: noteId(1),
      expectedVersion: 1,
      title: "Note 1",
      text: "theirs",
    });
    device.tell();
    one.read();
    other.read();
    one.type("mine 1");
    device.tell();
    other.type("mine 1 and two");
    device.tell();
    expect(one.elsewhere()).toBe("changed");
    one.drafts.keepMine(noteId(1));
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "mine 1 and two" }]);
  });

  it("still ask about a deleted one after the other wrote on", () => {
    const { one, other, device, host } = two();
    one.type("mine");
    device.tell();
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    one.read();
    other.read();
    other.type("mine and more");
    device.tell();
    expect(one.shown()?.text).toBe("mine and more");
    expect(one.elsewhere()).toBe("deleted");
  });

  it("send nothing the other is in the middle of", async () => {
    const { one, other, device, host } = two();
    one.type("one");
    one.loseAnswer();
    await one.drafts.save(noteId(1));
    one.type("one x");
    const answer = one.holdAnswer();
    void one.drafts.save(noteId(1));
    device.tell();
    other.type("one x and ha");
    device.tell();
    await answer();
    device.tell();
    expect(host.view().notes).toMatchObject([{ text: "one" }]);
    other.type("one x and half");
    await other.drafts.save(noteId(1));
    expect(other.elsewhere()).toBeUndefined();
    expect(host.view().notes).toMatchObject([{ text: "one x and half" }]);
  });

  it("pay no heed to an answer older than what the other saved", async () => {
    const { one, other, device, host, agree } = two();
    one.type("one");
    const answer = one.holdAnswer();
    void one.drafts.save(noteId(1));
    device.tell();
    other.type("one two");
    await other.drafts.save(noteId(1));
    other.type("one two three");
    device.tell();
    await answer();
    agree("one two three");
    await other.drafts.save(noteId(1));
    expect(host.view().notes).toMatchObject([{ text: "one two three" }]);
  });

  it("give way with a saved text, also one whose title may be gone on from", async () => {
    const { one, other, device } = two();
    one.drafts.write(noteId(1), { title: "Shopping ", text: "Milk" }, one.note());
    await one.drafts.save(noteId(1));
    device.tell();
    other.read();
    other.type("Milk and bread");
    device.tell();
    expect(one.shown()?.text).toBe("Milk and bread");
    expect(one.elsewhere()).toBeUndefined();
  });

  describe("that both wrote before either heard", () => {
    function apart() {
      const both = two();
      both.one.type("start one");
      both.other.type("start two");
      both.device.tell();
      // One has its words in storage. The other has its own only in itself, and asks.
      const [asks, stored] = both.one.elsewhere() ? [both.one, both.other] : [both.other, both.one];
      expect(stored.elsewhere()).toBeUndefined();
      expect(asks.drafts.held().get(noteId(1))).toMatchObject({
        elsewhere: "changed",
        unstored: true,
      });
      return { ...both, asks, stored };
    }

    it("show the other text when it is asked for", () => {
      const { asks, stored, agree } = apart();
      asks.drafts.drop(noteId(1));
      agree(stored.shown()?.text ?? "");
    });

    it("keep the one that is chosen, in both", async () => {
      const { asks, device, host } = apart();
      const text = asks.shown()?.text;
      asks.drafts.keepMine(noteId(1));
      await settled();
      device.tell();
      expect(host.view().notes).toMatchObject([{ text }]);
      asks.read();
      for (const held of [asks.drafts.held(), reopened(device)]) expect(held.size).toBe(0);
    });
  });

  it("ask which text stays when one has saved and the other wrote without hearing of it", async () => {
    const host = fakeNoteHost();
    const device = fakeDevice();
    const one = over(host, device);
    const id = one.drafts.begin("note");
    one.type("start", id);
    const other = over(host, device);
    one.type("start one", id);
    other.type("start two", id);
    await one.drafts.save(id);
    await other.drafts.save(id);
    expect(host.view().notes).toMatchObject([{ text: "start one" }]);
    expect(other.drafts.held().get(id)).toMatchObject({
      draft: { text: "start two" },
      elsewhere: "changed",
    });
    other.drafts.keepMine(id);
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "start two" }]);
  });
});
