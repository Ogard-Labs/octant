import { expect, it } from "vitest";
import type { NoteDraft } from "./noteDraftModel";
import { fakeDevice, noteId } from "./savedNotes.test-fixtures";
import { StoredNoteDrafts } from "./storedNoteDrafts";

const words = (text: string) => ({ title: "Plan", text });

function draft(text: string, more: Partial<NoteDraft> = {}): NoteDraft {
  return {
    id: noteId(1),
    kind: "note",
    ...words(text),
    projects: [],
    tags: [],
    base: { ...words("start"), version: 1 },
    sent: [],
    steps: { a: 1 },
    changedAt: "2026-11-14T10:00:00.000Z",
    ...more,
  };
}

/** What a window finds when two others have these, in either order: storage has one of its own. */
function found(one: NoteDraft, other: NoteDraft) {
  return [
    [one, other],
    [other, one],
  ].map((stored) => {
    const window = fakeDevice().open();
    for (const [at, each] of stored.entries())
      window.localStorage.setItem(
        `octant.notes.unsaved.v1:list:${each.id}:${String(at)}`,
        JSON.stringify(each),
      );
    return new StoredNoteDrafts("list", "here", window).others(noteId(1));
  });
}

it("gives the words that were written on top of others, whatever the clock said", () => {
  const last = draft("one two", { steps: { a: 1, b: 1 }, changedAt: "2026-11-14T09:00:00.000Z" });
  for (const texts of found(draft("one"), last)) expect(texts).toEqual([last]);
});

it("keeps no copy of words that others were written on top of", () => {
  const device = fakeDevice();
  const [one, other] = ["one", "other"].map(
    (writer) => new StoredNoteDrafts("list", writer, device.open()),
  );
  one?.put(draft("one"));
  device.tell();
  other?.put(draft("one two", { steps: { a: 1, b: 1 } }));
  device.tell();
  expect([one?.has(noteId(1)), other?.has(noteId(1))]).toEqual([false, true]);
});

/** The storage of one window, and another window's entry for the note as it hears of it. */
function hearing() {
  const { localStorage } = fakeDevice().open();
  const listeners: Array<(event: StorageEvent) => void> = [];
  const stored = new StoredNoteDrafts("list", "here", {
    localStorage,
    addEventListener: (_type, listener) => void listeners.push(listener),
  });
  const key = `octant.notes.unsaved.v1:list:${noteId(1)}:away`;
  const tell = (theirs: NoteDraft | undefined) => {
    const newValue = theirs === undefined ? null : JSON.stringify(theirs);
    for (const listen of listeners) listen(new StorageEvent("storage", { key, newValue }));
  };
  return { stored, tell };
}

it("hears of words that were taken out again by then only that they are over", () => {
  const { stored, tell } = hearing();
  const heard: string[] = [];
  stored.follow({ put: ({ text }) => heard.push(text), takenOut: () => undefined });
  tell(draft("one"));
  tell(draft("start"));
  expect(heard).toEqual(["start"]);
});

it("says that its own words may be gone only while it has some", () => {
  const { stored, tell } = hearing();
  const heard: boolean[] = [];
  stored.follow({ put: () => undefined, takenOut: (_id, own) => heard.push(own) });
  tell(undefined);
  stored.put(draft("one"));
  tell(undefined);
  stored.takeOut(noteId(1));
  tell(undefined);
  stored.put(draft("one"));
  stored.put(draft("start"));
  tell(undefined);
  expect(heard).toEqual([false, true, false, false]);
});

it("gives two copies of the same words as one, with the later base and every try on it", () => {
  const later = draft("one two", { base: { ...words("one"), version: 2 } });
  const earlier = draft("one two", { sent: [words("one")] });
  for (const texts of found(earlier, later)) expect(texts).toEqual([later]);
  const more = draft("one two", { sent: [words("one"), words("one two")] });
  for (const [text] of found(earlier, more)) expect(text?.sent).toEqual(more.sent);
});
