import {
  decodeSavedNoteCommand,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNote,
  type SavedNoteCommand,
  type SavedNoteKind,
  type SavedNoteListView,
} from "@octant/contracts/saved-notes";
import type { TodoProjectLink } from "@octant/contracts/todos";
import { reportLiveDrafts } from "../composer/liveComposerDrafts";
import { NOTE_DRAFTS_STORAGE } from "./noteDraftStorage";
import type { SavedNotes } from "./savedNotes";
import { wordsToSave } from "./savedNoteModel";
import { projectKey } from "./todoListModel";

export interface NoteWords {
  readonly title: string;
  readonly text: string;
}

/** A note or prompt as written on this device and not yet kept by the list host. */
export interface NoteDraft extends NoteWords {
  readonly id: string;
  readonly kind: SavedNoteKind;
  /** Where it belongs. A new one takes them along; a kept one's are set on the host at once. */
  readonly projects: ReadonlyArray<TodoProjectLink>;
  readonly tags: ReadonlyArray<string>;
  /** What the host held when the writing began; absent for one it is not known to have. */
  readonly base?: NoteWords & { readonly version: number };
  /** Sent, with no answer yet or ever: the host may hold any of these, and they are this draft's own. */
  readonly sent: ReadonlyArray<NoteWords>;
  readonly changedAt: string;
}

export interface HeldNote {
  readonly draft: NoteDraft;
  /** A save failed, was refused or could not be sent, or an earlier window left this. */
  readonly unsaved: boolean;
  /** Why the host refused it, in its own words. */
  readonly problem?: string;
  /** What another window or device did to it meanwhile. Nothing is saved until the person chooses. */
  readonly elsewhere?: "changed" | "deleted";
  readonly saving: boolean;
  /** Written in this window since the last try, so leaving it saves it. */
  readonly written: boolean;
  /** The host has these words; they wait only for the list on screen to hold them too. */
  readonly kept: boolean;
  /** This device's storage refused them, so they are in this window and nowhere else. */
  readonly unstored: boolean;
}

/** How long after the last key a text is saved without being left. */
const QUIET_MS = 10_000;

/** How many unanswered tries are remembered; each can be a whole text. */
const TRIES = 4;

function sameWords(one: NoteWords, other: NoteWords): boolean {
  return one.title === other.title && one.text === other.text;
}

function isEmpty(draft: NoteWords): boolean {
  return draft.title.trim() === "" && draft.text.trim() === "";
}

/** The host is known to hold all of it already. */
function isSaved({ kind, base, sent, ...words }: NoteDraft): boolean {
  return base !== undefined && sent.length === 0 && sameWords(wordsToSave(kind, words), base);
}

/** The change that saves the draft, or nothing while there is too little or too much to save. */
function commandFor(draft: NoteDraft): SavedNoteCommand | undefined {
  const { title, text } = wordsToSave(draft.kind, draft);
  if (title === "" || (draft.kind === "prompt" && text.trim() === "")) return undefined;
  try {
    return decodeSavedNoteCommand(
      draft.base === undefined
        ? {
            kind: "add-saved-note",
            noteId: draft.id,
            noteKind: draft.kind,
            title,
            text,
            projects: draft.projects,
            tags: draft.tags,
          }
        : {
            kind: "edit-saved-note",
            noteId: draft.id,
            expectedVersion: draft.base.version,
            title,
            text,
          },
    );
  } catch {
    return undefined;
  }
}

/** Reads back only what this file wrote; anything else is no draft. */
function draftFrom(stored: string | null): NoteDraft | undefined {
  if (stored === null) return undefined;
  try {
    const draft: NoteDraft = JSON.parse(stored);
    const { base } = draft;
    const read = {
      kind: "add-saved-note",
      noteId: draft.id,
      noteKind: draft.kind,
      title: "Read back",
      // One too long to save waits here for the person to shorten it.
      text: draft.text.slice(0, SAVED_NOTE_TEXT_MAX_CHARACTERS),
      projects: draft.projects,
      tags: draft.tags,
    };
    decodeSavedNoteCommand(read);
    for (const { title, text } of draft.sent) decodeSavedNoteCommand({ ...read, title, text });
    if (typeof draft.title !== "string" || Number.isNaN(Date.parse(draft.changedAt)))
      return undefined;
    if (base !== undefined)
      decodeSavedNoteCommand({
        kind: "edit-saved-note",
        noteId: draft.id,
        expectedVersion: base.version,
        title: base.title,
        text: base.text,
      });
    return draft;
  } catch {
    return undefined;
  }
}

/** Found on this device, written by another window or an earlier one. */
function leftBehind(draft: NoteDraft): HeldNote {
  return {
    draft,
    unsaved: true,
    saving: false,
    written: false,
    kept: false,
    unstored: false,
  };
}

/** What of `held` is left once it no longer waits for a choice between two devices. */
function settledElsewhere({ elsewhere: _elsewhere, problem: _problem, ...held }: HeldNote) {
  return held;
}

/** The draft as an edit of the note the host now holds. */
function onto(draft: NoteDraft, note: SavedNote): NoteDraft {
  const { title, text, version, projects, tags } = note;
  // The tries up to the one it holds are over; a later one may still arrive.
  const over = draft.sent.findLastIndex((sent) => sameWords(sent, note));
  return {
    ...draft,
    projects,
    tags,
    base: { title, text, version },
    sent: draft.sent.slice(over + 1),
  };
}

/**
 * What the person has written and the list host does not hold yet, for one list.
 * It outlives the page, so leaving the page still saves, and it is in this
 * device's storage from the first key, so a crash loses nothing. Words another
 * window left behind are shown and never sent on their own.
 *
 * A save can be lost on its way back: the host has the words and this window
 * never hears of it. So what was sent is remembered with the draft, and is told
 * apart from words that really came from elsewhere.
 */
export class NoteDrafts {
  readonly #prefix: string;
  readonly #listeners = new Set<() => void>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Saves asked for while one was under way. */
  readonly #again = new Set<string>();
  #held: ReadonlyMap<string, HeldNote> = new Map();
  #change: SavedNotes["change"] | undefined;
  #canSend = false;
  #seen: ReadonlyMap<string, SavedNote> = new Map();
  #seenView: SavedNoteListView | undefined;

  constructor(listKey: string) {
    this.#prefix = `${NOTE_DRAFTS_STORAGE}${listKey}:`;
    // Followed while the page is closed too: another window may write, save and
    // go, and coming back here must neither show nor write over what it left.
    globalThis.addEventListener("storage", this.#follow);
    try {
      const { localStorage } = globalThis;
      const found = new Map<string, HeldNote>();
      for (let at = 0; at < localStorage.length; at += 1) {
        const key = localStorage.key(at);
        if (!key?.startsWith(this.#prefix)) continue;
        const draft = draftFrom(localStorage.getItem(key));
        if (draft !== undefined) found.set(draft.id, leftBehind(draft));
      }
      this.#held = found;
    } catch {
      // No storage here: what is written stays for this window's life.
    }
  }

  readonly held = (): ReadonlyMap<string, HeldNote> => this.#held;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Whether closing this window would lose words. */
  readonly wouldLose = (): boolean => [...this.#held.values()].some((held) => held.unstored);

  /** How changes reach the list host now, and whether they may. */
  connect(change: SavedNotes["change"], canSend: boolean): void {
    this.#change = change;
    this.#canSend = canSend;
  }

  /** An empty one to write in: the one already waiting for words, if there is one. */
  begin(kind: SavedNoteKind): string {
    for (const { draft } of this.#held.values()) {
      if (draft.kind === kind && draft.base === undefined && isEmpty(draft)) return draft.id;
    }
    const id = crypto.randomUUID();
    const changedAt = new Date().toISOString();
    this.#put({
      draft: { id, kind, title: "", text: "", projects: [], tags: [], sent: [], changedAt },
      unsaved: false,
      saving: false,
      written: false,
      kept: false,
    });
    return id;
  }

  /** The person typed: kept on this device now, on the list host once it is left or rests. */
  write(id: string, words: NoteWords, note: SavedNote | undefined): void {
    const held = this.#held.get(id);
    const draft = held?.draft ?? (note === undefined ? undefined : draftOf(note));
    if (draft === undefined) return;
    // Typed and taken back: there is nothing to save, and nothing to keep.
    const { base, sent } = draft;
    if (
      base !== undefined &&
      sameWords(words, base) &&
      sent.length === 0 &&
      held?.saving !== true &&
      held?.elsewhere === undefined
    )
      return this.drop(id);
    this.#put({
      ...(held ?? { saving: false }),
      draft: { ...draft, ...words, changedAt: new Date().toISOString() },
      unsaved: held?.unsaved === true || !this.#canSend,
      written: true,
      kept: false,
    });
    this.#rest(id);
  }

  /** The Projects and tags of one the host has never had go with its first save. False for any other. */
  place(id: string, places: Partial<Pick<NoteDraft, "projects" | "tags">>): boolean {
    const held = this.#held.get(id);
    if (held === undefined || held.draft.base !== undefined) return false;
    this.#put({ ...held, draft: { ...held.draft, ...places } });
    return true;
  }

  /** The person went elsewhere: what was written is saved, and an empty one is gone. */
  leave(id: string): void {
    const held = this.#held.get(id);
    if (held === undefined || held.kept) return;
    if (isEmpty(held.draft) || isSaved(held.draft)) return this.drop(id);
    if (commandFor(held.draft) === undefined) this.#put({ ...held, unsaved: true });
    else this.settle(id);
  }

  /** Saves what was written since the last try: the window is no longer in front. */
  settle(id: string): void {
    if (this.#held.get(id)?.written === true) void this.save(id);
  }

  async save(id: string): Promise<void> {
    this.#stopTimer(id);
    const held = this.#held.get(id);
    if (held === undefined || held.kept || held.elsewhere !== undefined) return;
    if (held.saving) {
      if (held.written) this.#again.add(id);
      return;
    }
    await this.#send(held, true);
    if (this.#again.delete(id)) void this.save(id);
  }

  /**
   * The list as the window now shows it. A draft nobody else touched follows the
   * new version; one whose words were changed elsewhere waits for the person.
   */
  reconcile(view: SavedNoteListView): void {
    if (view === this.#seenView) return;
    this.#seenView = view;
    const before = this.#seen;
    this.#seen = new Map(view.notes.map((note) => [String(note.id), note]));
    for (const [id, held] of this.#held) {
      if (held.saving) continue;
      if (held.kept) this.drop(id);
      else if (this.#seen.has(id)) this.#match(id);
      // Only what this window saw in the list can be seen to have left it: a new
      // one from another window may be younger than the list.
      else if (before.has(id)) this.#gone(id);
    }
  }

  /** The person keeps their words: on the version there is now, or as a new one. */
  keepMine(id: string): string {
    const held = this.#held.get(id);
    if (held === undefined) return id;
    const note = held.elsewhere === "deleted" ? undefined : this.#seen.get(id);
    const { base: _base, ...words } = { ...held.draft, sent: [] };
    // A deleted one never comes back under its own name.
    const draft = note === undefined ? { ...words, id: crypto.randomUUID() } : onto(words, note);
    this.#put({ ...settledElsewhere(held), draft, unsaved: false });
    if (draft.id !== id) this.drop(id);
    void this.save(draft.id);
    return draft.id;
  }

  /** Its deletion failed, so what was being written in it is still there too. */
  putBack(held: HeldNote): void {
    this.#put({ ...held, saving: false, written: true });
  }

  drop(id: string): void {
    this.#stopTimer(id);
    this.#again.delete(id);
    const held = this.#held.get(id);
    if (held === undefined) return;
    const next = new Map(this.#held);
    const newer = this.#newer(held.draft);
    if (newer === undefined) {
      next.delete(id);
      this.#forget(id);
    } else next.set(id, leftBehind(newer));
    this.#show(next);
    this.#match(id);
  }

  async #send(held: HeldNote, again: boolean): Promise<void> {
    const { draft } = held;
    const { id } = draft;
    const command = isSaved(draft) ? undefined : commandFor(draft);
    if (command === undefined) {
      // Nothing to send, or not yet; the page says what is missing.
      if (!isEmpty(draft)) this.#put({ ...held, written: false });
      return;
    }
    if (!this.#canSend || this.#change === undefined) {
      this.#put({ ...held, unsaved: true, written: false });
      return;
    }
    const words = wordsToSave(draft.kind, draft);
    const others = draft.sent.filter((sent) => !sameWords(sent, words));
    const sent = { ...draft, sent: [...others, words].slice(-TRIES) };
    this.#put({ ...held, draft: sent, saving: true, written: false });

    const outcome = await this.#change(command);
    const list = outcome.status === "refused" ? await outcome.now : undefined;
    const now = this.#held.get(id);
    // The person took the other text, or deleted it.
    if (now === undefined) return;
    const { problem: _problem, ...rest } = now;
    const answered = { ...rest, saving: false };

    if (outcome.status === "saved") return this.#keep(answered, sent, outcome.view);
    if (outcome.status === "failed") {
      this.#put({ ...answered, unsaved: true });
      // A list that came while the save was out may hold it, or other words.
      return this.#match(id);
    }
    const { reason, message } = outcome.refusal;
    const stale = reason === "changed-elsewhere" || reason === "not-found";
    this.#put({
      ...answered,
      draft: { ...answered.draft, sent: others },
      unsaved: true,
      ...(stale ? {} : { problem: message }),
    });
    if (list !== undefined) this.reconcile(list);
    if (reason === "not-found") return this.#gone(id);
    // Without the list there is no telling whose words are there; the next try asks again.
    if (reason !== "changed-elsewhere" || list === undefined) return;
    this.#match(id);
    // They were its own, from a save whose answer was lost. What was written since goes on top.
    const own = this.#held.get(id);
    if (again && own !== undefined && own.elsewhere === undefined) await this.#send(own, false);
  }

  /** The host took `sent`. What was typed since is written on top of it. */
  #keep(
    held: Omit<HeldNote, "problem">,
    sent: NoteDraft,
    view: SavedNoteListView | undefined,
  ): void {
    const { id } = sent;
    const note = view?.notes.find((each) => String(each.id) === id);
    const untouched = sameWords(held.draft, sent);
    if (note === undefined) {
      // Not in this list: `sent` still knows the words when it comes.
      if (untouched) this.drop(id);
      else this.#put(held);
      return;
    }
    if (sent.base === undefined) this.#placeAgain(held.draft, note);
    // Only the spaces a title ends in differ: the person may be about to go on.
    const spacesOnly = sameWords(wordsToSave(sent.kind, sent), note) && !sameWords(sent, note);
    const kept = untouched && !(spacesOnly && sent.title.trim() !== "");
    if (kept && view === this.#seenView) return this.drop(id);
    this.#put({
      ...held,
      draft: {
        ...onto(held.draft, note),
        ...(kept ? { title: note.title, text: note.text } : {}),
        sent: [],
      },
      unsaved: false,
      written: !untouched,
      kept,
    });
    if (!untouched) this.#rest(id);
  }

  /** The draft beside its note in the list. Its own words are written on; others wait for the person. */
  #match(id: string): void {
    const held = this.#held.get(id);
    const note = this.#seen.get(id);
    if (held === undefined || note === undefined || held.saving || held.kept) return;
    const { draft } = held;
    const { base, sent } = draft;
    // A save's answer is newer than a list read before it.
    if (base !== undefined && base.version > note.version) return;
    const wanted = sameWords(wordsToSave(draft.kind, draft), note);
    const lost = sent.some((words) => sameWords(words, note));
    if (!wanted && !lost && (base === undefined || !sameWords(base, note))) {
      if (isSaved(draft)) return this.drop(id);
      if (held.elsewhere === "changed") return;
      this.#stopTimer(id);
      this.#put({ ...settledElsewhere(held), unsaved: true, elsewhere: "changed" });
      return;
    }
    if (base === undefined && lost) this.#placeAgain(draft, note);
    if (sameWords(draft, note)) return this.drop(id);
    if (wanted || lost || held.elsewhere !== undefined || base?.version !== note.version)
      this.#put({
        ...(held.elsewhere === undefined ? held : settledElsewhere(held)),
        draft: onto(draft, note),
        unsaved: held.unsaved && !wanted,
      });
  }

  /** It is no longer on the host. What was written in it waits for the person. */
  #gone(id: string): void {
    const held = this.#held.get(id);
    if (held === undefined || held.elsewhere === "deleted") return;
    if (isSaved(held.draft) || isEmpty(held.draft)) return this.drop(id);
    this.#stopTimer(id);
    this.#put({ ...settledElsewhere(held), unsaved: true, elsewhere: "deleted" });
  }

  /** Placed while its first save was out, or after the answer to it was lost. */
  #placeAgain({ projects, tags }: NoteDraft, note: SavedNote): void {
    const noteId = note.id;
    const keys = (links: ReadonlyArray<TodoProjectLink>) => links.map(projectKey).join("\n");
    if (keys(projects) !== keys(note.projects))
      void this.#change?.(
        decodeSavedNoteCommand({ kind: "set-saved-note-projects", noteId, projects }),
      );
    if (tags.join("\n") !== note.tags.join("\n"))
      void this.#change?.(decodeSavedNoteCommand({ kind: "set-saved-note-tags", noteId, tags }));
  }

  #put(held: Omit<HeldNote, "unstored">): void {
    const { draft, saving, written } = held;
    const newer = written ? undefined : this.#newer(draft);
    const next = new Map(this.#held);
    if (newer === undefined) next.set(draft.id, { ...held, unstored: !this.#store(held) });
    else next.set(draft.id, saving ? { ...held, unstored: false } : leftBehind(newer));
    this.#show(next);
  }

  /** False where these words should be in storage and are not. */
  #store({ draft, kept }: Pick<HeldNote, "draft" | "kept">): boolean {
    if (kept || isEmpty(draft) || isSaved(draft)) {
      this.#forget(draft.id);
      return true;
    }
    try {
      globalThis.localStorage.setItem(this.#prefix + draft.id, JSON.stringify(draft));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * What another window wrote in it after this one did, such as while a save was
   * out. The later words keep their place in storage, and take this one's here.
   */
  #newer({ id, changedAt }: NoteDraft): NoteDraft | undefined {
    try {
      const stored = draftFrom(globalThis.localStorage.getItem(this.#prefix + id));
      return stored !== undefined && stored.changedAt > changedAt ? stored : undefined;
    } catch {
      return undefined;
    }
  }

  #forget(id: string): void {
    try {
      globalThis.localStorage.removeItem(this.#prefix + id);
    } catch {
      // Nothing was stored.
    }
  }

  #show(held: ReadonlyMap<string, HeldNote>): void {
    this.#held = held;
    for (const listener of this.#listeners) listener();
  }

  #rest(id: string): void {
    this.#stopTimer(id);
    this.#timers.set(
      id,
      setTimeout(() => void this.save(id), QUIET_MS),
    );
  }

  #stopTimer(id: string): void {
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
  }

  /** Another window of this device wrote, saved or dropped one of the same list. */
  readonly #follow = (event: StorageEvent): void => {
    if (!event.key?.startsWith(this.#prefix)) return;
    const id = event.key.slice(this.#prefix.length);
    const held = this.#held.get(id);
    // Words of this window's own are never taken from under the person.
    if (held !== undefined && (held.written || held.saving || held.unstored)) return;
    if (held?.kept === true && event.newValue === null) return;
    const draft = draftFrom(event.newValue);
    const next = new Map(this.#held);
    if (draft === undefined) next.delete(id);
    else next.set(id, leftBehind(draft));
    this.#show(next);
    this.#match(id);
  };
}

/** The note as the host holds it, ready to be written in. */
function draftOf(note: SavedNote): NoteDraft {
  const { kind, title, text, projects, tags, updatedAt } = note;
  const words = { id: String(note.id), kind, title, text, projects, tags };
  return onto({ ...words, sent: [], changedAt: updatedAt }, note);
}

const lists = new Map<string, NoteDrafts>();

/** The one keeper of a list's drafts in this window. */
export function noteDraftsFor(listKey: string): NoteDrafts {
  let drafts = lists.get(listKey);
  if (drafts === undefined) {
    drafts = new NoteDrafts(listKey);
    // Storage can be full or blocked. Closing the window then asks first.
    reportLiveDrafts(drafts.wouldLose);
    lists.set(listKey, drafts);
  }
  return drafts;
}
