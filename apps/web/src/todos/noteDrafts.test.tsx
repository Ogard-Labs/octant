import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeSavedNoteCommand,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNote,
} from "@octant/contracts/saved-notes";
import { confirmFilesClose, filesClosePromptSnapshot } from "../checkout/filesCloseGuard";
import type { NotePlaces } from "./noteDraftModel";
import { NoteDrafts, noteDraftsFor, type HeldNote } from "./noteDrafts";
import { noteRows } from "./savedNoteModel";
import type { SavedNoteChangeOutcome } from "./savedNotes";
import {
  fakeDevice,
  fakeNoteHost,
  fixtureNote,
  NOTE_HOST,
  noteId,
} from "./savedNotes.test-fixtures";
import type { NoteWindow } from "./storedNoteDrafts";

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
  const placeOnHost = async (id: string, { projects, tags }: Partial<NotePlaces>) => {
    if (projects !== undefined)
      await change({ kind: "set-saved-note-projects", noteId: id, projects });
    if (tags !== undefined) await change({ kind: "set-saved-note-tags", noteId: id, tags });
  };
  /** Whether the window can reach the host from here on. */
  const connect = (canSend: boolean) => drafts.connect(change, canSend, placeOnHost);
  connect(true);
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
  /** Another device writes in one. */
  const rewrite = (text: string, id = noteId(1)) => {
    const now = host.view().notes.find((each) => String(each.id) === id) as SavedNote;
    const { title, version: expectedVersion } = now;
    host.apply({ kind: "edit-saved-note", noteId: id, expectedVersion, title, text });
  };
  return {
    drafts,
    change,
    connect,
    host,
    note,
    device,
    loseAnswer,
    holdAnswer,
    elsewhere,
    rewrite,
    read,
    shown,
    type,
  };
}
const settled = () => vi.advanceTimersByTimeAsync(0);
/** A Project to put one in. */
const [{ projects: storefront } = { projects: [] }] = fakeNoteHost([
  fixtureNote(1, { projects: [{ hostId: NOTE_HOST, projectId: noteId(9), name: "Storefront" }] }),
]).view().notes;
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

  it("has nothing left to save once what was typed during a save is taken back", async () => {
    const { drafts, type, change, holdAnswer } = over();
    type("one");
    const answer = holdAnswer();
    void drafts.save(noteId(1));
    type("one two");
    type("one");
    await answer();
    expect(drafts.held().get(noteId(1))).toMatchObject({ kept: true, unsaved: false });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(change).toHaveBeenCalledTimes(1);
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

  it.each([
    { tries: "short ones", length: 1, arrived: 1 },
    { tries: "the longest there are", length: SAVED_NOTE_TEXT_MAX_CHARACTERS, arrived: 0 },
  ])("is known again among many that came to nothing: $tries", async ({ length, arrived }) => {
    const { drafts, change, type, loseAnswer, read, elsewhere, note } = over();
    const text = (at: number) => String(at).padEnd(length, "x");
    for (let at = 0; at < 7; at += 1) {
      type(text(at));
      if (at === arrived) loseAnswer();
      else change.mockResolvedValueOnce({ status: "failed", message: "Gone." });
      await drafts.save(noteId(1));
    }
    read();
    expect(elsewhere()).toBeUndefined();
    await drafts.save(noteId(1));
    expect(note().text).toBe(text(6));
  });

  it("is not seen in the same words from another device, once the host has gone on", async () => {
    const { drafts, change, type, read, elsewhere, rewrite } = over();
    change.mockResolvedValue({ status: "failed", message: "Gone." });
    for (const text of ["a", "ab"]) {
      type(text);
      await drafts.save(noteId(1));
    }
    rewrite("theirs");
    read();
    drafts.keepMine(noteId(1));
    await settled();
    rewrite("a");
    read();
    expect(elsewhere()).toBe("changed");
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
    const { drafts, change, connect, note } = over();
    connect(false);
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
    const { drafts, note, device, elsewhere, rewrite, read } = over();
    drafts.write(noteId(1), { title: "Shopping ", text: "Milk" }, note());
    await drafts.save(noteId(1));
    await vi.advanceTimersByTimeAsync(60_000);
    // Still there to go on from, and nothing a later window would find unsaved.
    expect(drafts.held().get(noteId(1))).toMatchObject({
      draft: { title: "Shopping " },
      unsaved: false,
    });
    expect(reopened(device).size).toBe(0);
    rewrite("Milk and bread");
    read();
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
    held.rewrite("theirs");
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

  it("asks no more once what was written here is taken back", async () => {
    const { drafts, type, read } = await conflicted();
    type("The words of 1");
    read();
    expect(drafts.held().size).toBe(0);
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

  it("takes a tag picked after it was deleted along into the new one", async () => {
    const { drafts, host, note } = over();
    drafts.write(noteId(1), { title: "Note 1", text: "mine" }, note());
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    drafts.reconcile(host.view());
    expect(drafts.place(noteId(1), { tags: ["trip"] })).toBe(true);
    drafts.keepMine(noteId(1));
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "mine", tags: ["trip"] }]);
  });

  it("takes the tags it was given beside the question along, should it then be deleted", async () => {
    const { drafts, host, read, elsewhere } = await conflicted();
    host.apply({ kind: "set-saved-note-tags", noteId: noteId(1), tags: ["trip"] });
    read();
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    read();
    expect(elsewhere()).toBe("deleted");
    drafts.keepMine(noteId(1));
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "mine", tags: ["trip"] }]);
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

  it("waits for a choice, too, when that save failed after the list had said so", async () => {
    const { drafts, host, type, holdAnswer, read, elsewhere } = over();
    type("mine");
    const answer = holdAnswer("failed");
    void drafts.save(noteId(1));
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    read();
    await answer();
    expect(elsewhere()).toBe("deleted");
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

describe("a new one that was emptied after its first save was sent", () => {
  it.each(["out", "lost"])("stays on the host, with that save's answer %s", async (answered) => {
    const { drafts, host, holdAnswer, loseAnswer, rewrite, read, type } = over(fakeNoteHost());
    const id = drafts.begin("note");
    type("F", id);
    let answer: (() => Promise<void>) | undefined;
    if (answered === "out") answer = holdAnswer();
    else loseAnswer();
    const saving = drafts.save(id);
    // The phone shows it by now, and is written in.
    rewrite("From the phone", id);
    type("", id);
    drafts.leave(id);
    await answer?.();
    await saving;
    read();
    expect(host.view().notes).toMatchObject([{ text: "From the phone" }]);
    expect(drafts.held().size).toBe(0);
  });
});

describe("one that could not be deleted", () => {
  const heldOf = (drafts: NoteDrafts) => drafts.held().get(noteId(1)) as HeldNote;

  it.each(["being written", "being saved"])(
    "has back what was %s, and that is saved",
    async (at) => {
      const { drafts, type, note, holdAnswer } = over();
      type("half");
      const answer = at === "being saved" ? holdAnswer("failed") : undefined;
      if (answer !== undefined) void drafts.save(noteId(1));
      const was = heldOf(drafts);
      drafts.drop(noteId(1));
      await answer?.();
      drafts.putBack(was);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(note().text).toBe("half");
    },
  );

  it("has it back as saved when that save arrived meanwhile", async () => {
    const { drafts, type, read, holdAnswer } = over();
    type("half");
    const answer = holdAnswer();
    void drafts.save(noteId(1));
    const was = heldOf(drafts);
    drafts.drop(noteId(1));
    await answer();
    read();
    drafts.putBack(was);
    expect(drafts.held().size).toBe(0);
  });

  it("has it back when another window's copy of it came and went meanwhile", () => {
    const { drafts, device, type } = over();
    type("half");
    const was = heldOf(drafts);
    const other = device.open().localStorage;
    const key = other.key(0) ?? "";
    const copy = other.getItem(key) ?? "";
    drafts.drop(noteId(1));
    other.setItem(`${key}-other`, copy);
    device.tell();
    drafts.putBack(was);
    other.removeItem(`${key}-other`);
    device.tell();
    expect(heldOf(drafts)).toMatchObject({ draft: { text: "half" }, unstored: false });
  });

  it("keeps what was written in it since, here", () => {
    const { drafts, type, shown } = over();
    type("before");
    const was = heldOf(drafts);
    drafts.drop(noteId(1));
    type("since");
    drafts.putBack(was);
    expect(shown()?.text).toBe("since");
  });
});

describe("where one belongs, after an answer that was lost", () => {
  it.each(["nothing", "a Project"])(
    "is what another device made it, with %s chosen here since",
    async (chosen) => {
      const { drafts, host, loseAnswer, read, type } = over(fakeNoteHost());
      const id = drafts.begin("note");
      type("First", id);
      loseAnswer();
      await drafts.save(id);
      host.apply({ kind: "set-saved-note-tags", noteId: id, tags: ["phone"] });
      if (chosen === "a Project") drafts.place(id, { projects: storefront });
      read();
      await settled();
      expect(host.view().notes).toMatchObject([
        { projects: chosen === "a Project" ? storefront : [], tags: ["phone"] },
      ]);
    },
  );
});

describe("where a new one belongs", () => {
  it("is where it was put while its first save was out, in turn with what comes after", async () => {
    const { drafts, type, holdAnswer, host } = over(fakeNoteHost());
    const id = drafts.begin("note");
    type("First", id);
    const [saved, placed] = [holdAnswer(), holdAnswer()];
    void drafts.save(id);
    drafts.place(id, { tags: ["trip"] });
    await saved();
    expect(drafts.placing.asked().get(id)).toEqual({ tags: ["trip"] });
    // The answer says that the host has it, before any list does.
    expect(drafts.place(id, { tags: ["home"] })).toBe(false);
    await placed();
    expect(drafts.placing.asked().size).toBe(0);
    expect(host.view().notes).toMatchObject([{ text: "First", tags: ["trip"] }]);
  });

  it("is where it was put last, also when the list had no room for it at first", async () => {
    const { drafts, change, type, host } = over(fakeNoteHost());
    const id = drafts.begin("note");
    type("First", id);
    const refusal = { kind: "todo-refused", reason: "list-full", message: "Full." } as const;
    const now = Promise.resolve(host.view());
    change.mockResolvedValueOnce({ status: "refused", refusal, now });
    const saved = drafts.save(id);
    drafts.place(id, { tags: ["trip"] });
    await saved;
    // Answered, so the host has nothing of it.
    expect(drafts.held().get(id)?.draft.sent).toEqual([]);
    drafts.place(id, { tags: ["home"] });
    await drafts.save(id);
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "First", tags: ["home"] }]);
  });

  it("is not asked for once more where the save that came through took it along", async () => {
    const { drafts, change, type, host } = over(fakeNoteHost());
    const id = drafts.begin("note");
    type("First", id);
    change.mockResolvedValueOnce({ status: "failed", message: "Gone." });
    await drafts.save(id);
    const places = { projects: storefront, tags: ["trip"] };
    drafts.place(id, places);
    await drafts.save(id);
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "First", ...places }]);
    expect(change).toHaveBeenCalledTimes(2);
  });

  it("is there though the list could not be read when its words were refused", async () => {
    const { drafts, change, type, loseAnswer, rewrite, read, host } = over(fakeNoteHost());
    const id = drafts.begin("note");
    type("First", id);
    loseAnswer();
    await drafts.save(id);
    rewrite("From the phone", id);
    const refusal = { kind: "todo-refused", reason: "changed-elsewhere", message: "No." } as const;
    change.mockResolvedValueOnce({ status: "refused", refusal, now: Promise.resolve(undefined) });
    await drafts.save(id);
    expect(drafts.place(id, { tags: ["trip"] })).toBe(true);
    read();
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "From the phone", tags: ["trip"] }]);
  });

  describe("put there after the answer to its first save was lost, with other words there since", () => {
    async function asked({ told = "by its list", tags = ["trip"], away = false } = {}) {
      const window = over(fakeNoteHost());
      const { drafts, type, loseAnswer, rewrite, read, elsewhere, host, connect } = window;
      const id = drafts.begin("note");
      type("First", id);
      loseAnswer();
      await drafts.save(id);
      if (tags.length > 0) drafts.place(id, { tags });
      rewrite("From the phone", id);
      if (away) connect(false);
      if (told === "by its list") read();
      else await drafts.save(id);
      await settled();
      expect(elsewhere(id)).toBe("changed");
      const there = () => host.view().notes.map(({ text, tags }) => [text, ...tags]);
      return { ...window, id, there };
    }

    it.each(["by its list", "by a refusal"])(
      "is there before a text is chosen, told of the others %s",
      async (told) => {
        const { drafts, id, there } = await asked({ told });
        expect(there()).toEqual([["From the phone", "trip"]]);
        expect(drafts.place(id, { tags: ["home"] })).toBe(false);
      },
    );

    it("is for the page to put there at once, when none of it waits here", async () => {
      const { drafts, id } = await asked({ told: "by a refusal", tags: [] });
      expect(drafts.place(id, { tags: ["trip"] })).toBe(false);
    });

    it.each(["keepMine", "takeTheirs"] as const)(
      "stays where another device has put it since, after %s",
      async (choose) => {
        const { drafts, id, there, read, host } = await asked();
        host.apply({ kind: "set-saved-note-tags", noteId: id, tags: ["work"] });
        read();
        drafts[choose](id);
        await settled();
        expect(there()).toEqual([[choose === "keepMine" ? "First" : "From the phone", "work"]]);
      },
    );

    it("is asked for when the other text is taken before the host could be told", async () => {
      const { drafts, id, there, read } = await asked({ away: true });
      expect(there()).toEqual([["From the phone"]]);
      drafts.takeTheirs(id);
      await settled();
      expect(there()).toEqual([["From the phone", "trip"]]);
      read();
      expect(drafts.held().size).toBe(0);
    });

    it.each(["First", "From the phone"])(
      "waits with its words, here “%s”, while they are kept with the host away",
      async (text) => {
        const { drafts, connect, id, there, read } = await asked({ away: true });
        drafts.write(id, { title: "First", text }, undefined);
        drafts.keepMine(id);
        await settled();
        expect(drafts.place(id, { tags: ["home"] })).toBe(true);
        expect(there()).toEqual([["From the phone"]]);
        connect(true);
        await drafts.save(id);
        await settled();
        expect(there()).toEqual([[text, "home"]]);
        read();
        expect(drafts.held().size).toBe(0);
      },
    );

    it("is put there once, though its words still wait", async () => {
      const { drafts, connect, id, there, read, host } = await asked({ away: true });
      drafts.keepMine(id);
      connect(true);
      host.apply({ kind: "set-saved-note-tags", noteId: id, tags: ["phone"] });
      read();
      await settled();
      expect(there()).toEqual([["From the phone", "trip"]]);
      host.apply({ kind: "set-saved-note-tags", noteId: id, tags: ["home"] });
      read();
      await settled();
      expect(there()).toEqual([["From the phone", "home"]]);
      expect(drafts.held().get(id)?.draft.text).toBe("First");
    });

    it("goes along with its words into a new one when it is deleted meanwhile", async () => {
      const window = await asked({ away: true });
      const { drafts, connect, id, there, read, elsewhere, shown, host } = window;
      drafts.keepMine(id);
      connect(true);
      host.apply({ kind: "delete-saved-note", noteId: id });
      read();
      expect(elsewhere(id)).toBe("deleted");
      expect(shown(id)?.tags).toEqual(["trip"]);
      expect(drafts.keepMine(id)).not.toBe(id);
      await settled();
      expect(there()).toEqual([["First", "trip"]]);
    });

    it("goes along, too, when it is deleted right after it was put there", async () => {
      const { drafts, id, there, read, elsewhere, host } = await asked();
      expect(there()).toEqual([["From the phone", "trip"]]);
      host.apply({ kind: "delete-saved-note", noteId: id });
      read();
      expect(elsewhere(id)).toBe("deleted");
      drafts.keepMine(id);
      await settled();
      expect(there()).toEqual([["First", "trip"]]);
    });
  });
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
    const { one, other, device, host } = two();
    one.type("half");
    device.tell();
    await vi.advanceTimersByTimeAsync(9_000);
    one.type("half and whole");
    device.tell();
    // The window it was written in cannot reach the host, and one is opened in the middle of it.
    one.connect(false);
    const opened = over(host, device);
    const unsaved = () =>
      [other, opened].map(({ drafts }) => drafts.held().get(noteId(1))?.unsaved);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(unsaved()).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(unsaved()).toEqual([true, true]);
    await other.drafts.save(noteId(1));
    expect(other.note().text).toBe("half and whole");
  });

  it("save a new one that one of them tags after the other could not save it", async () => {
    const { one, other, device, host } = two(fakeNoteHost());
    const id = one.drafts.begin("note");
    one.type("Pack", id);
    one.connect(false);
    device.tell();
    other.drafts.place(id, { tags: ["trip"] });
    device.tell();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(host.view().notes).toMatchObject([{ text: "Pack", tags: ["trip"] }]);
  });

  describe("with a tag picked in one of them while the first save is out", () => {
    /** The host has it already, and both lists say so before its answer does. */
    async function tagged() {
      const windows = two(fakeNoteHost());
      const { one, other, device } = windows;
      const id = one.drafts.begin("note");
      one.type("Pack", id);
      const answer = one.holdAnswer();
      void one.drafts.save(id);
      one.drafts.place(id, { projects: storefront, tags: ["trip"] });
      device.tell();
      for (const { read } of [one, other]) read();
      await settled();
      device.tell();
      return { ...windows, id, answer };
    }

    it("show it there, though their lists do not", async () => {
      const { one, other, host } = await tagged();
      for (const { drafts } of [one, other])
        expect(noteRows("note", host.view().notes, drafts.held())).toMatchObject([
          { title: "Pack", projects: storefront, tags: ["trip"] },
        ]);
    });

    it("leave it to that one to put it there, with what is picked after it", async () => {
      const { one, other, device, host, id, answer } = await tagged();
      expect(one.drafts.place(id, { tags: ["trip", "home"] })).toBe(true);
      await answer();
      device.tell();
      await vi.advanceTimersByTimeAsync(40_000);
      expect(host.view().notes).toMatchObject([{ text: "Pack", tags: ["trip", "home"] }]);
      expect(other.change).not.toHaveBeenCalled();
      for (const { drafts, read } of [one, other]) {
        read();
        expect(drafts.held().size).toBe(0);
      }
    });

    it("have the other put it there once that one is gone", async () => {
      const { other, device, host } = await tagged();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(host.view().notes).toMatchObject([{ text: "Pack", tags: ["trip"] }]);
      other.read();
      expect(other.drafts.held().size).toBe(0);
      expect(reopened(device).size).toBe(0);
    });
  });

  it("have one put a tag there at once that it picked for what the other sent", async () => {
    const { one, other, device, host } = two(fakeNoteHost());
    const id = one.drafts.begin("note");
    one.type("Pack", id);
    one.loseAnswer();
    await one.drafts.save(id);
    device.tell();
    other.drafts.place(id, { tags: ["trip"] });
    other.read();
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "Pack", tags: ["trip"] }]);
  });

  it("leave a tag to the one it was picked in when the other's save is answered", async () => {
    const { one, other, device, host } = two(fakeNoteHost());
    const id = one.drafts.begin("note");
    one.type("Pack", id);
    const answer = one.holdAnswer();
    void one.drafts.save(id);
    device.tell();
    other.type("Pack more", id);
    other.drafts.place(id, { tags: ["trip"] });
    device.tell();
    await answer();
    device.tell();
    expect(one.change).toHaveBeenCalledTimes(1);
    other.read();
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "Pack", tags: ["trip"] }]);
    // Once, whatever another device does after it.
    host.apply({ kind: "set-saved-note-tags", noteId: id, tags: ["home"] });
    other.read();
    await other.drafts.save(id);
    expect(host.view().notes).toMatchObject([{ text: "Pack more", tags: ["home"] }]);
  });

  it("put it where it belongs once, though its words wait in both", async () => {
    const { one, other, device, host } = two(fakeNoteHost());
    const id = one.drafts.begin("note");
    one.type("Pack", id);
    one.loseAnswer();
    await one.drafts.save(id);
    one.drafts.place(id, { tags: ["trip"] });
    device.tell();
    one.rewrite("From the phone", id);
    for (const { read } of [other, one]) read();
    await settled();
    device.tell();
    expect(host.view().notes).toMatchObject([{ tags: ["trip"] }]);
    host.apply({ kind: "set-saved-note-tags", noteId: id, tags: ["home"] });
    await vi.advanceTimersByTimeAsync(40_000);
    for (const window of [other, one]) {
      window.read();
      expect(window.elsewhere(id)).toBe("changed");
    }
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "From the phone", tags: ["home"] }]);
  });

  it.each([{ there: [] }, { there: ["home"] }])(
    "keep the tag picked in one when it takes the other's text with $there, before the list has any",
    async ({ there }) => {
      const { one, other, device, host } = two(fakeNoteHost());
      const id = one.drafts.begin("note");
      one.type("First", id);
      const answer = one.holdAnswer();
      void one.drafts.save(id);
      device.tell();
      one.type("First and more", id);
      other.type("First and other", id);
      if (there.length > 0) other.drafts.place(id, { tags: there });
      device.tell();
      one.drafts.place(id, { tags: ["trip"] });
      expect(one.elsewhere(id)).toBe("changed");
      one.drafts.takeTheirs(id);
      await settled();
      device.tell();
      for (const { shown } of [one, other])
        expect(shown(id)).toMatchObject({ text: "First and other", tags: ["trip"] });
      await answer();
      device.tell();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(host.view().notes).toMatchObject([{ text: "First and other", tags: ["trip"] }]);
    },
  );

  it("keep the later tags of the other where one of them has earlier ones left to put there", async () => {
    const { one, other, device, host } = two(fakeNoteHost());
    const id = one.drafts.begin("note");
    one.type("Pack", id);
    one.loseAnswer();
    await one.drafts.save(id);
    // The host is slow with what the one put there before.
    const before = Promise.withResolvers<void>();
    one.drafts.placing.place(id, { projects: [] }, () => before.promise);
    one.drafts.place(id, { tags: ["trip"] });
    device.tell();
    one.read();
    other.drafts.place(id, { tags: ["trip", "home"] });
    device.tell();
    before.resolve();
    await settled();
    device.tell();
    for (const { shown } of [one, other]) expect(shown(id)?.tags).toEqual(["trip", "home"]);
    other.read();
    await settled();
    expect(host.view().notes).toMatchObject([{ text: "Pack", tags: ["trip", "home"] }]);
  });

  it("show none as saved that one of them knows to be deleted", async () => {
    const { one, other, device, host } = two();
    one.type("mine");
    const answer = one.holdAnswer();
    void one.drafts.save(noteId(1));
    device.tell();
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    other.read();
    expect(other.elsewhere()).toBe("deleted");
    await answer();
    device.tell();
    expect(other.drafts.held().size).toBe(0);
    one.type("mine and more");
    device.tell();
    expect(other.elsewhere()).toBe("deleted");
  });

  it("call what the other writes while a save of one fails unsaved only once it is left", async () => {
    const { one, other, device } = two();
    one.type("one");
    const answer = one.holdAnswer("failed");
    void one.drafts.save(noteId(1));
    one.type("one and");
    device.tell();
    other.connect(false);
    other.type("one and two");
    device.tell();
    await answer();
    const held = () => one.drafts.held().get(noteId(1));
    expect(held()).toMatchObject({ draft: { text: "one and two" }, unsaved: false });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(held()).toMatchObject({ draft: { text: "one and two" }, unsaved: true });
  });

  it("both say so when words one took back come to the host after that", async () => {
    const { one, other, device, host } = two();
    one.type("mine");
    const arrives = Promise.withResolvers<void>();
    one.change.mockImplementationOnce(async (command) => {
      await arrives.promise;
      host.apply(command);
      return { status: "saved", view: host.view() };
    });
    void one.drafts.save(noteId(1));
    device.tell();
    other.type("The words of 1");
    const answer = other.holdAnswer();
    void other.drafts.save(noteId(1));
    device.tell();
    arrives.resolve();
    await settled();
    device.tell();
    await answer();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(host.view().notes).toMatchObject([{ text: "mine" }]);
    for (const { drafts } of [one, other])
      expect(drafts.held().get(noteId(1))).toMatchObject({
        draft: { text: "The words of 1" },
        unsaved: true,
      });
  });

  it("keep what one writes though its place is gone before it hears who took it out", () => {
    const { localStorage } = fakeDevice().open();
    const listeners: Array<(event: StorageEvent) => void> = [];
    const window: NoteWindow = {
      localStorage,
      addEventListener: (_type, listener) => void listeners.push(listener),
    };
    const { drafts, type } = over(undefined, { open: () => window, tell: () => undefined });
    type("mine");
    const key = localStorage.key(0) ?? "";
    localStorage.removeItem(key);
    for (const listen of listeners)
      listen(new StorageEvent("storage", { key: `${key}-other`, newValue: null }));
    expect(drafts.held().get(noteId(1))?.draft.text).toBe("mine");
    expect(localStorage.key(0)).toBe(key);
  });

  it("call what the other left unsaved after giving way to it with words taken back", async () => {
    const { one, other, device } = two();
    one.type("mine");
    other.type("theirs");
    device.tell();
    one.connect(false);
    other.type("The words of 1");
    const held = () => other.drafts.held().get(noteId(1));
    expect(held()).toMatchObject({ draft: { text: "mine" }, unsaved: false });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(held()).toMatchObject({ draft: { text: "mine" }, unsaved: true });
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

  it("do not bring back what one let go of before it heard of the other", async () => {
    const { one, other, device } = two();
    one.type("one");
    const answer = one.holdAnswer("failed");
    void one.drafts.save(noteId(1));
    device.tell();
    other.type("one and two");
    device.tell();
    // Now both have the same words in storage.
    await answer();
    other.drafts.drop(noteId(1));
    device.tell();
    for (const window of [one, other]) expect(window.drafts.held().size).toBe(0);
    expect(reopened(device).size).toBe(0);
  });

  it.each(["one", "other"] as const)(
    "ask about a save that arrives after the other let go of it and the %s began anew",
    async (writer) => {
      const windows = two();
      const { one, other, device, host } = windows;
      one.type("one");
      const answer = one.holdAnswer();
      void one.drafts.save(noteId(1));
      device.tell();
      other.drafts.drop(noteId(1));
      device.tell();
      windows[writer].type("two");
      device.tell();
      await answer();
      expect(one.elsewhere()).toBe("changed");
      await other.drafts.save(noteId(1));
      expect(other.elsewhere()).toBe("changed");
      expect(host.view().notes).toMatchObject([{ text: "one" }]);
    },
  );

  it("ask when one began anew in a note the other could not delete", () => {
    const { one, other, device } = two();
    one.type("before");
    device.tell();
    const was = other.drafts.held().get(noteId(1)) as HeldNote;
    other.drafts.drop(noteId(1));
    device.tell();
    one.type("anew");
    device.tell();
    other.drafts.putBack(was);
    device.tell();
    expect([one, other].map((each) => [each.shown()?.text, each.elsewhere()])).toEqual([
      ["anew", "changed"],
      ["before", "changed"],
    ]);
  });

  it("keep what one wrote on in a note the other could not delete", () => {
    const { one, other, device, agree } = two();
    one.type("before");
    device.tell();
    const was = other.drafts.held().get(noteId(1)) as HeldNote;
    other.drafts.drop(noteId(1));
    // It has not heard of that yet.
    one.type("before and after");
    device.tell();
    other.drafts.putBack(was);
    agree("before and after");
  });

  it("put back what the other took out before it heard of the last of it", () => {
    const { one, other, device, host } = two();
    one.type("a");
    device.tell();
    one.type("a and b");
    other.type("a and c");
    device.tell();
    for (const window of [one, other]) expect(window.elsewhere()).toBe("changed");
    const later = over(host, device);
    expect(later.elsewhere()).toBe("changed");
    const found = [later.shown()?.text];
    later.drafts.drop(noteId(1));
    found.push(later.shown()?.text);
    expect(found.sort()).toEqual(["a and b", "a and c"]);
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
      other.connect(false);
      // By a clock that was set back meanwhile, these are the older words.
      vi.setSystemTime(Date.now() - 60_000);
      other.type("one more and two");
      device.tell();
      await answer();
      agree("one more and two");
      one.read();
      other.read();
      agree("one more and two");
      other.connect(true);
      await other.drafts.save(noteId(1));
      expect(host.view().notes).toMatchObject([{ text: "one more and two" }]);
    },
  );

  it("go on from the last words written, also while a choice waits", async () => {
    const { one, other, device, host } = two();
    one.type("mine");
    one.rewrite("theirs");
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

  it("ask nothing while a save is out, though a list from before it has no such note", async () => {
    const { one, other, device, host } = two(fakeNoteHost());
    const before = host.view();
    const id = one.drafts.begin("note");
    one.type("Pack", id);
    await one.drafts.save(id);
    for (const { read } of [one, other]) read();
    other.type("Pack a", id);
    const answer = other.holdAnswer();
    void other.drafts.save(id);
    other.drafts.reconcile(before);
    device.tell();
    one.type("Pack a tent", id);
    device.tell();
    expect(other.elsewhere(id)).toBeUndefined();
    await answer();
    other.read();
    expect(other.drafts.held().get(id)).toMatchObject({ draft: { text: "Pack a tent" } });
    expect(other.elsewhere(id)).toBeUndefined();
  });

  it("go by the answer to a save for the text it gave way to, not by a list from before", async () => {
    const { one, other, device, host } = two(fakeNoteHost());
    const before = host.view();
    const id = one.drafts.begin("note");
    one.type("Pack", id);
    await one.drafts.save(id);
    device.tell();
    for (const { read } of [one, other]) read();
    other.type("Pack a", id);
    const answer = other.holdAnswer();
    void other.drafts.save(id);
    one.type("Pack b", id);
    device.tell();
    other.drafts.reconcile(before);
    other.drafts.takeTheirs(id);
    await answer();
    expect(other.shown(id)?.text).toBe("Pack b");
    // The host has the text that was given up, so the person is asked about that one.
    expect(other.elsewhere(id)).toBe("changed");
  });

  it("ask about a deleted one once the save of a text that gave way to the other's fails", async () => {
    const { one, other, device, host } = two();
    one.type("mine");
    const answer = one.holdAnswer("failed");
    void one.drafts.save(noteId(1));
    other.type("theirs");
    device.tell();
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    one.read();
    one.drafts.takeTheirs(noteId(1));
    await answer();
    expect(one.shown()?.text).toBe("theirs");
    expect(one.elsewhere()).toBe("deleted");
  });

  it.each(["in the last list", "never in one"])(
    "still ask about a deleted one after the other wrote on, %s and with none to read now",
    async (known) => {
      const listed = known === "in the last list";
      const { one, other, device, host } = two(fakeNoteHost(listed ? [fixtureNote(1)] : []));
      const id = listed ? noteId(1) : one.drafts.begin("note");
      host.apply({ kind: "delete-saved-note", noteId: id });
      one.change.mockImplementationOnce(async (command) => {
        const refusal = host.apply(command);
        if (refusal.kind !== "todo-refused") throw new Error("It is deleted.");
        return { status: "refused", refusal, now: Promise.resolve(undefined) };
      });
      one.type("one", id);
      await one.drafts.save(id);
      device.tell();
      other.type("one and two", id);
      device.tell();
      expect(one.shown(id)?.text).toBe("one and two");
      expect(one.elsewhere(id)).toBe("deleted");
    },
  );

  it("still ask about a deleted one when the other, with an older list, takes its words back", async () => {
    const { one, other, device, host } = two();
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    one.type("mine");
    await one.drafts.save(noteId(1));
    other.type("The words of 1 and more");
    other.type("The words of 1");
    device.tell();
    expect(one.shown()?.text).toBe("mine");
    expect(one.elsewhere()).toBe("deleted");
  });

  it("count words as stored that the other stored, also where one has no room", () => {
    const host = fakeNoteHost([fixtureNote(1)]);
    const device = fakeDevice();
    const full = device.open();
    const [one, other] = [over(host, device), over(host, { ...device, open: () => full })];
    vi.spyOn(full.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Full.", "QuotaExceededError");
    });
    one.type("mine");
    device.tell();
    one.rewrite("theirs");
    other.read();
    const held = other.drafts.held().get(noteId(1));
    expect(held).toMatchObject({ elsewhere: "changed", unstored: false });
  });

  it.each([
    { room: "for no more words", left: 0 },
    { room: "for nothing at all", left: 1 },
  ])("leave no saved words here and answer no more, with room $room", async ({ left }) => {
    const host = fakeNoteHost([fixtureNote(1)]);
    const device = fakeDevice();
    const full = device.open();
    const store = full.localStorage.setItem;
    const [one, other] = [over(host, device), over(host, { ...device, open: () => full })];
    one.type("mine");
    one.connect(false);
    device.tell();
    vi.spyOn(full.localStorage, "setItem").mockImplementation((key, value) => {
      const { text }: { readonly text: string } = JSON.parse(value);
      if (left > 0 || text !== "") throw new DOMException("Full.", "QuotaExceededError");
      store(key, value);
    });
    await other.drafts.save(noteId(1));
    other.read();
    device.tell();
    expect(other.note().text).toBe("mine");
    expect(reopened(device).size).toBe(left);
    // What the one still has here goes when its own list says that it is saved.
    one.read();
    device.tell();
    expect(one.drafts.held().size).toBe(0);
    expect(reopened(device).size).toBe(0);
  });

  it("know what one of them sent, though the other heard first that a tag was set", async () => {
    const { one, other, device, host } = two();
    one.type("mine");
    device.tell();
    host.apply({ kind: "set-saved-note-tags", noteId: noteId(1), tags: ["trip"] });
    other.read();
    one.loseAnswer();
    await one.drafts.save(noteId(1));
    device.tell();
    one.type("mine, and more");
    device.tell();
    for (const window of [one, other]) {
      window.read();
      expect(window.elsewhere()).toBeUndefined();
    }
    await one.drafts.save(noteId(1));
    expect(host.view().notes).toMatchObject([{ text: "mine, and more", tags: ["trip"] }]);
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

  describe("that wrote before either heard", () => {
    /** All of them ask, and all the words are in storage. */
    function apart() {
      const both = two();
      const third = over(both.host, both.device);
      const windows = [both.one, both.other, third];
      for (const [at, window] of windows.entries()) window.type(`start ${String(at)}`);
      both.device.tell();
      for (const window of windows)
        expect(window.drafts.held().get(noteId(1))).toMatchObject({
          elsewhere: "changed",
          unstored: false,
        });
      return { ...both, third, windows };
    }

    it("show another text when it is asked for, and save the last one left", async () => {
      const { one, other, third, device, host, agree } = apart();
      one.drafts.drop(noteId(1));
      device.tell();
      expect(one.elsewhere()).toBe("changed");
      third.drafts.drop(noteId(1));
      agree("start 1");
      expect(third.shown()?.text).toBe("start 1");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(other.change).toHaveBeenCalledTimes(1);
      expect(host.view().notes).toMatchObject([{ text: "start 1" }]);
    });

    it("keep the one that is chosen, in all", async () => {
      const { third, windows, device, host } = apart();
      third.drafts.keepMine(noteId(1));
      await settled();
      device.tell();
      expect(host.view().notes).toMatchObject([{ text: "start 2" }]);
      for (const window of windows) window.read();
      for (const held of [...windows.map(({ drafts }) => drafts.held()), reopened(device)])
        expect(held.size).toBe(0);
    });

    it.each([1, 2])(
      "save the one that is chosen while a save is out, after %i failed",
      async (n) => {
        const { one, other, device, host } = two();
        one.type("one");
        other.type("other");
        const answer = one.holdAnswer("failed");
        void one.drafts.save(noteId(1));
        device.tell();
        one.drafts.keepMine(noteId(1));
        if (n === 2) one.change.mockResolvedValueOnce({ status: "failed", message: "Gone." });
        await answer();
        if (n === 1) expect(host.view().notes).toMatchObject([{ text: "one" }]);
        else
          expect(one.drafts.held().get(noteId(1))).toMatchObject({ saving: false, unsaved: true });
      },
    );

    it("leave every text to a window opened later", () => {
      const { device, host } = apart();
      const later = over(host, device);
      const found = [];
      for (let left = 3; left > 0; left -= 1) {
        expect(later.elsewhere()).toBe(left > 1 ? "changed" : undefined);
        found.push(later.shown()?.text);
        later.drafts.drop(noteId(1));
      }
      expect(found.sort()).toEqual(["start 0", "start 1", "start 2"]);
      expect(later.drafts.held().size).toBe(0);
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
