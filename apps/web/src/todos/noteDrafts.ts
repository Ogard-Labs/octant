import {
  decodeSavedNoteCommand,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNote,
  type SavedNoteCommand,
  type SavedNoteKind,
  type SavedNoteListView,
} from "@octant/contracts/saved-notes";
import type { TodoProjectLink } from "@octant/contracts/todos";
import { askBeforeClosing } from "./noteClosing";
import { NOTE_DRAFTS_STORAGE } from "./noteDraftStorage";
import { NotePlacing } from "./notePlacing";
import type { SavedNotes } from "./savedNotes";
import { wordsToSave } from "./savedNoteModel";
import { projectKey } from "./todoListModel";

export interface NoteWords {
  readonly title: string;
  readonly text: string;
}

/** Where a note or prompt belongs. */
export interface NotePlaces {
  readonly projects: ReadonlyArray<TodoProjectLink>;
  readonly tags: ReadonlyArray<string>;
}

/**
 * A note or prompt as written on this device and not yet kept by the list host.
 * A new one takes its places along; a kept one's are set on the host at once.
 */
export interface NoteDraft extends NoteWords, NotePlaces {
  readonly id: string;
  readonly kind: SavedNoteKind;
  /** Where it was put after a first save was sent, which the host may have as it was before. */
  readonly placed?: Partial<NotePlaces>;
  /** What the host held when the writing began; absent for one it is not known to have. */
  readonly base?: NoteWords & { readonly version: number };
  /** Sent on `base` and not answered, yet or ever: the host may hold any of these as its own. */
  readonly sent: ReadonlyArray<NoteWords>;
  /** The changes in it: the last one of each window that wrote in it. */
  readonly steps: Readonly<Record<string, number>>;
  readonly changedAt: string;
}

export interface HeldNote {
  readonly draft: NoteDraft;
  /** A save failed, was refused or could not be sent, or another window left this. */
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
  /** This device's storage refused them, or holds another window's, so they are in this window only. */
  readonly unstored: boolean;
}

/** What is known of one before the keeper adds where its words are. */
type Held = Omit<HeldNote, "saving" | "unstored">;

/** The window the drafts are in, with the storage it shares with the other windows of this device. */
export interface NoteWindow {
  readonly localStorage: Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
  addEventListener(type: "storage", listener: (event: StorageEvent) => void): void;
}

/** How long after the last key a text is saved without being left. */
const QUIET_MS = 10_000;

/** How long another window's words rest before they count as left there. It saves them before this. */
const LEFT_MS = 15_000;

/** How much unanswered tries may hold together: many short ones, or five whole texts. */
const TRIES_CHARACTERS = 5 * SAVED_NOTE_TEXT_MAX_CHARACTERS;

/** The host took the first that came and refused the rest, so the first stays and then the last. */
function remembered(tries: ReadonlyArray<NoteWords>): ReadonlyArray<NoteWords> {
  const kept = [...tries];
  const characters = () => kept.reduce((sum, { text }) => sum + text.length, 0);
  while (characters() > TRIES_CHARACTERS) kept.splice(1, 1);
  return kept;
}

function sameWords(one: NoteWords, other: NoteWords): boolean {
  return one.title === other.title && one.text === other.text;
}

export function isEmpty(draft: NoteWords): boolean {
  return draft.title.trim() === "" && draft.text.trim() === "";
}

/** The host is known to hold all of it already. */
function isSaved({ kind, base, sent, ...words }: NoteDraft): boolean {
  return base !== undefined && sent.length === 0 && sameWords(wordsToSave(kind, words), base);
}

/** The tries left in `draft` once `sent` is answered. Those on a later version are other ones. */
function triesAfter(draft: NoteDraft, sent: NoteDraft): ReadonlyArray<NoteWords> {
  if (draft.base?.version !== sent.base?.version) return draft.sent;
  const answered = wordsToSave(sent.kind, sent);
  return draft.sent.filter((words) => !sameWords(words, answered));
}

/** Nothing in it has to be kept on this device. */
function isOver(draft: NoteDraft): boolean {
  return isEmpty(draft) || isSaved(draft);
}

/** The host has it, or may have: a first save was sent, whatever was heard of it. */
export function mayBeOnHost({ base, sent }: NoteDraft): boolean {
  return base !== undefined || sent.length > 0;
}

/** Whether `one` has every change `other` has: it is the same, or was written on top of it. */
function holds(one: Pick<NoteDraft, "steps">, other: Pick<NoteDraft, "steps">): boolean {
  return Object.entries(other.steps).every(([writer, step]) => (one.steps[writer] ?? 0) >= step);
}

/** One that holds both. */
function together(one: NoteDraft["steps"], other: NoteDraft["steps"]): NoteDraft["steps"] {
  const steps = { ...one };
  for (const [writer, step] of Object.entries(other))
    steps[writer] = Math.max(step, steps[writer] ?? 0);
  return steps;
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
    decodeSavedNoteCommand({ ...read, ...draft.placed });
    for (const { title, text } of draft.sent) decodeSavedNoteCommand({ ...read, title, text });
    if (typeof draft.title !== "string" || Number.isNaN(Date.parse(draft.changedAt)))
      return undefined;
    if (!Object.values(draft.steps).every(Number.isInteger)) return undefined;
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

/** Not where only the spaces a title ends in differ: the person may be about to go on from them. */
function mayRetitle(draft: NoteWords, note: NoteWords): boolean {
  return draft.title === note.title || draft.title.trim() !== note.title;
}

/** Found on this device, written by another window or an earlier one. */
function foundHere(draft: NoteDraft, unsaved: boolean): Held {
  return { draft, unsaved, written: false, kept: false };
}

/** What of `held` is left once it no longer waits for a choice between two texts. */
function settledElsewhere({ elsewhere: _elsewhere, problem: _problem, ...held }: Held): Held {
  return held;
}

/**
 * The draft as an edit of the note the host now holds. Once the words there are
 * others than it was written on, no earlier try can still be taken.
 */
function onto({ placed: _placed, ...draft }: NoteDraft, note: SavedNote): NoteDraft {
  const { title, text, version, projects, tags } = note;
  const sent = draft.base !== undefined && sameWords(draft.base, note) ? draft.sent : [];
  return { ...draft, projects, tags, base: { title, text, version }, sent };
}

/**
 * What the person has written and the list host does not hold yet, for one list.
 * It outlives the page, so leaving the page still saves, and it is in this
 * device's storage from the first key, so a crash loses nothing.
 *
 * Every window shows what is in storage, and a window gives up words of its own
 * only for a text that was written on top of them. Where two were written apart,
 * both are kept and the person chooses. What another window wrote is shown and
 * never sent on its own.
 *
 * A save can be lost on its way back: the host has the words and this window
 * never hears of it. So what was sent is remembered with the draft, and is told
 * apart from words that really came from elsewhere. Only a secret the host hid
 * is not known again, and then the person is asked.
 */
export class NoteDrafts {
  readonly #prefix: string;
  readonly #window: NoteWindow;
  /** This window among those that write, and how many changes it has made. */
  readonly #writer = crypto.randomUUID();
  #step = 0;
  readonly #listeners = new Set<() => void>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Those with a save under way, those that were left again meanwhile, and when each is over. */
  readonly #out = new Set<string>();
  readonly #again = new Set<string>();
  readonly #runs = new Map<string, Promise<void>>();
  #held: ReadonlyMap<string, HeldNote> = new Map();
  #change: SavedNotes["change"] | undefined;
  #canSend = false;
  #seen: ReadonlyMap<string, SavedNote> = new Map();
  #seenView: SavedNoteListView | undefined;
  /** Where those the host has were last put. */
  readonly placing = new NotePlacing();

  constructor(listKey: string, window: NoteWindow = globalThis) {
    this.#prefix = `${NOTE_DRAFTS_STORAGE}${listKey}:`;
    this.#window = window;
    // Followed while the page is closed too: another window may write, save and
    // go, and coming back here must neither show nor write over what it left.
    window.addEventListener("storage", this.#follow);
    try {
      const { localStorage } = window;
      const found = new Map<string, HeldNote>();
      for (let at = 0; at < localStorage.length; at += 1) {
        const key = localStorage.key(at);
        if (!key?.startsWith(this.#prefix)) continue;
        const draft = draftFrom(localStorage.getItem(key));
        if (draft !== undefined)
          found.set(draft.id, { ...foundHere(draft, true), saving: false, unstored: false });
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

  /** How changes reach the list host now, and whether they may. */
  connect(change: SavedNotes["change"], canSend: boolean): void {
    this.#change = change;
    this.#canSend = canSend;
  }

  /** An empty one to write in: the one already waiting for words, if there is one. */
  begin(kind: SavedNoteKind): string {
    for (const { draft } of this.#held.values()) {
      if (draft.kind === kind && !mayBeOnHost(draft) && isEmpty(draft)) return draft.id;
    }
    const id = crypto.randomUUID();
    const places = { projects: [], tags: [] };
    const changedAt = new Date().toISOString();
    this.#put({
      draft: { id, kind, title: "", text: "", ...places, sent: [], steps: {}, changedAt },
      unsaved: false,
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
    const next = this.#changed(draft, words);
    // Typed and taken back: there is nothing to save, and nothing to keep.
    const takenBack = isSaved(next) && next.base !== undefined && sameWords(next, next.base);
    if (takenBack && held?.saving !== true && held?.elsewhere === undefined) return this.#end(next);
    this.#put({
      ...held,
      draft: next,
      unsaved: held?.unsaved === true || !this.#canSend,
      written: true,
      kept: false,
    });
    this.#rested(id, QUIET_MS, () => this.settle(id));
  }

  /** The Projects and tags of one the host has never had go with its first save. False for any other. */
  place(id: string, places: Partial<NotePlaces>): boolean {
    const held = this.#held.get(id);
    if (held === undefined || held.draft.base !== undefined) return false;
    const { draft } = held;
    const placed = mayBeOnHost(draft) ? { placed: { ...draft.placed, ...places } } : {};
    this.#put({ ...held, draft: this.#changed(draft, { ...places, ...placed }) });
    return true;
  }

  /** The person went elsewhere: what was written is saved, and an empty one is gone. */
  leave(id: string): void {
    const held = this.#held.get(id);
    if (held === undefined || held.kept) return;
    const { draft } = held;
    if (isOver(draft)) this.#end(draft);
    else if (commandFor(draft) === undefined) this.#put({ ...held, unsaved: true });
    else this.settle(id);
    // Begun, sent and emptied again: the host lets go of it too.
    if (isEmpty(draft) && draft.base === undefined && mayBeOnHost(draft) && this.#canSend)
      void this.#change?.(decodeSavedNoteCommand({ kind: "delete-saved-note", noteId: id }));
  }

  /** Saves what was written since the last try: the window is no longer in front. */
  settle(id: string): void {
    if (this.#held.get(id)?.written === true) void this.save(id);
  }

  /** Over once all of it is answered, also what was written while an earlier save was out. */
  async save(id: string): Promise<void> {
    this.#stopTimer(id);
    const held = this.#held.get(id);
    if (held === undefined || held.kept || held.elsewhere !== undefined) return;
    if (held.saving) {
      if (held.written) this.#again.add(id);
      return this.#runs.get(id);
    }
    const run = this.#send(held, true).then(() =>
      this.#again.delete(id) ? this.save(id) : undefined,
    );
    this.#runs.set(id, run);
    await run;
    if (this.#runs.get(id) === run) this.#runs.delete(id);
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
      if (held.kept) {
        if (this.#seen.has(id)) this.#known(held.draft);
        else this.#set(id, undefined);
      } else if (this.#seen.has(id)) this.#match(id);
      // Only what this window saw in the list can be seen to have left it: a new
      // one from another window may be younger than the list.
      else if (before.has(id)) this.#gone(id);
    }
  }

  /** The person keeps their words: on the version there is now, or as a new one. */
  keepMine(id: string): string {
    const held = this.#held.get(id);
    if (held === undefined) return id;
    const { base: _base, ...words } = held.draft;
    const note = this.#seen.get(id);
    const draft: NoteDraft =
      held.elsewhere === "deleted"
        ? // A deleted one never comes back under its own name.
          { ...words, id: crypto.randomUUID(), sent: [] }
        : {
            ...(note === undefined ? held.draft : onto(held.draft, note)),
            // Chosen over what another window wrote, so it takes the place of that too.
            steps: together(words.steps, this.#stored(id)?.steps ?? {}),
          };
    this.#put({ ...settledElsewhere(held), draft, unsaved: false });
    if (draft.id !== id) this.drop(id);
    void this.save(draft.id);
    return draft.id;
  }

  /** Its deletion failed, so what was being written in it is still there too. */
  putBack(held: HeldNote): void {
    this.#put({ ...held, written: true });
  }

  /** The person lets go of these words. */
  drop(id: string): void {
    const draft = this.#held.get(id)?.draft;
    if (draft !== undefined) this.#end({ ...draft, title: "", text: "" });
  }

  /** The draft with a change made in this window. */
  #changed(draft: NoteDraft, change: Partial<NoteDraft>): NoteDraft {
    this.#step += 1;
    return {
      ...draft,
      ...change,
      steps: { ...draft.steps, [this.#writer]: this.#step },
      changedAt: new Date().toISOString(),
    };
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
    const sent = { ...draft, sent: remembered([...triesAfter(draft, draft), words]) };
    this.#out.add(id);
    this.#put({ ...held, draft: sent, written: false });

    const outcome = await this.#change(command);
    const list = outcome.status === "refused" ? await outcome.now : undefined;
    this.#out.delete(id);
    const now = this.#held.get(id);
    // The person took the other text or deleted it, or another window saved more.
    if (now === undefined) return;
    if (now.kept) return this.#known(now.draft);
    const { problem: _problem, ...answered } = now;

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
      draft: { ...answered.draft, sent: triesAfter(answered.draft, sent) },
      unsaved: true,
      ...(stale ? {} : { problem: message }),
    });
    if (list !== undefined) this.reconcile(list);
    if (reason === "not-found") return this.#gone(id);
    // Without the list there is no telling whose words are there; the next try asks again.
    if (reason !== "changed-elsewhere" || list === undefined) return;
    this.#match(id);
    // They were its own, from a save whose answer was lost. What was written since goes on
    // top, but not what another window is in the middle of.
    const own = this.#held.get(id);
    if (!again || own === undefined || own.elsewhere !== undefined) return;
    if (own.written || holds(sent, own.draft)) await this.#send(own, false);
  }

  /** The host took `sent`. What was written since goes on top of it. */
  #keep(held: Held, sent: NoteDraft, view: SavedNoteListView | undefined): void {
    const { id } = sent;
    const note = view?.notes.find((each) => String(each.id) === id);
    const whole = holds(sent, held.draft);
    // Not in this list: `sent` still knows the words when it comes.
    if (note === undefined) return whole ? this.drop(id) : this.#put(held);
    const { base } = held.draft;
    // Another window has saved more on top of it since.
    if (base !== undefined && base.version > note.version) return this.#put(held);
    this.#placeAgain(held.draft, note);
    const tries = whole ? [] : triesAfter(held.draft, sent);
    const draft = onto({ ...held.draft, sent: tries }, note);
    if (whole && mayRetitle(draft, note))
      return this.#end({ ...draft, title: note.title, text: note.text });
    this.#put({ ...held, draft, unsaved: !whole && !held.written && held.unsaved });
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
      if (isSaved(draft)) return this.#end(draft);
      if (held.elsewhere !== "changed")
        this.#put({ ...settledElsewhere(held), unsaved: true, elsewhere: "changed" });
      return;
    }
    if (base === undefined) this.#placeAgain(draft, note);
    const next = onto(draft, note);
    if (isSaved(next) && mayRetitle(draft, note))
      return this.#end({ ...next, title: note.title, text: note.text });
    if (isSaved(next) || held.elsewhere !== undefined || base?.version !== note.version)
      this.#put({
        ...(held.elsewhere === undefined ? held : settledElsewhere(held)),
        draft: next,
        unsaved: held.unsaved && !isSaved(next),
      });
  }

  /** It is no longer on the host. What was written in it waits for the person. */
  #gone(id: string): void {
    const held = this.#held.get(id);
    if (held === undefined || held.elsewhere === "deleted") return;
    if (isOver(held.draft)) return this.drop(id);
    this.#put({ ...settledElsewhere(held), unsaved: true, elsewhere: "deleted" });
  }

  /** Placed here while its first save was out, or after the answer to it was lost. */
  #placeAgain({ placed }: NoteDraft, note: SavedNote): void {
    const noteId = note.id;
    const { projects, tags } = placed ?? {};
    const keys = (links: ReadonlyArray<TodoProjectLink>) => links.map(projectKey).join("\n");
    if (projects !== undefined && keys(projects) !== keys(note.projects))
      void this.#change?.(
        decodeSavedNoteCommand({ kind: "set-saved-note-projects", noteId, projects }),
      );
    if (tags !== undefined && tags.join("\n") !== note.tags.join("\n"))
      void this.#change?.(decodeSavedNoteCommand({ kind: "set-saved-note-tags", noteId, tags }));
  }

  /**
   * What this window now has of it, in storage too. Words another window wrote
   * on top keep their place there and take this one's here. Words written apart
   * keep it as well, and the person chooses.
   */
  #put(held: Held): void {
    const { draft } = held;
    const theirs = this.#stored(draft.id);
    if (theirs === undefined || holds(draft, theirs))
      this.#set(draft.id, held, !this.#store(draft));
    else if (holds(theirs, draft) || isSaved(draft)) this.#take(theirs);
    else this.#set(draft.id, { ...held, unsaved: true, elsewhere: "changed" }, true);
  }

  /** Saved or let go. What another window wrote apart from it is shown in its place. */
  #end(draft: NoteDraft): void {
    const theirs = this.#stored(draft.id);
    if (theirs !== undefined && !holds(draft, theirs)) return this.#take(theirs);
    this.#store(draft);
    this.#known(draft);
  }

  /** One that is saved is shown from here until the list on screen has it too. */
  #known(draft: NoteDraft): void {
    const listed = this.#seen.get(draft.id)?.version ?? 0;
    const ahead = !isEmpty(draft) && listed < (draft.base?.version ?? 0);
    this.#set(draft.id, ahead ? { ...foundHere(draft, false), kept: true } : undefined);
  }

  /** What another window made of it, in place of what this one had. */
  #take(theirs: NoteDraft): void {
    const { id } = theirs;
    if (isOver(theirs)) return this.#known(theirs);
    const held = this.#held.get(id);
    // The same words, and only what the host has of them is news.
    const same = held !== undefined && !held.kept && holds(held.draft, theirs);
    const now = same ? { ...settledElsewhere(held), draft: theirs } : foundHere(theirs, false);
    const deleted = { unsaved: true, elsewhere: "deleted" } as const;
    this.#set(id, held?.elsewhere === "deleted" ? { ...now, ...deleted } : now);
    this.#match(id);
    if (!same) this.#rested(id, LEFT_MS, () => this.#left(id));
  }

  /** The other window is gone, or cannot save it: this one offers to. */
  #left(id: string): void {
    const held = this.#held.get(id);
    if (held !== undefined) this.#set(id, { ...held, unsaved: true }, held.unstored);
  }

  /** Another window of this device wrote, saved or dropped one of the same list. */
  readonly #follow = (event: StorageEvent): void => {
    if (!event.key?.startsWith(this.#prefix)) return;
    // One taken out of storage says nothing: what became of it was put there just before.
    const theirs = draftFrom(event.newValue);
    if (theirs === undefined) return;
    const held = this.#held.get(theirs.id);
    const older = held !== undefined && holds(held.draft, theirs);
    if (held === undefined || holds(theirs, held.draft) || (isOver(held.draft) && !older))
      return this.#take(theirs);
    // Written apart from the words here. If these took their place in storage, theirs go back
    // there: the window that wrote them may be gone.
    const stored = this.#stored(theirs.id);
    if (!older && !isOver(theirs) && !(stored !== undefined && holds(stored, theirs)))
      this.#store(theirs);
    this.#put(held);
  };

  #stored(id: string): NoteDraft | undefined {
    try {
      return draftFrom(this.#window.localStorage.getItem(this.#prefix + id));
    } catch {
      return undefined;
    }
  }

  /**
   * False where words that should be in storage are not. One with nothing left to
   * keep is put there a last time before it is taken out, so the other windows
   * learn whether it was saved or dropped.
   */
  #store(draft: NoteDraft): boolean {
    const key = this.#prefix + draft.id;
    const over = isOver(draft);
    try {
      const { localStorage } = this.#window;
      if (over && localStorage.getItem(key) === null) return true;
      try {
        localStorage.setItem(key, JSON.stringify(draft));
      } finally {
        if (over) localStorage.removeItem(key);
      }
      return true;
    } catch {
      return over;
    }
  }

  #set(id: string, held: Held | undefined, unstored = false): void {
    const next = new Map(this.#held);
    if (held === undefined) next.delete(id);
    else next.set(id, { ...held, unstored, saving: this.#out.has(id) });
    // Only what was written here is saved without being asked for, and not past a choice.
    if (held?.written !== true || held.elsewhere !== undefined) this.#again.delete(id);
    if (held === undefined || held.kept || held.elsewhere !== undefined) this.#stopTimer(id);
    this.#held = next;
    for (const listener of this.#listeners) listener();
  }

  /** What to do once nothing more has come for a while. */
  #rested(id: string, ms: number, act: () => void): void {
    this.#stopTimer(id);
    this.#timers.set(id, setTimeout(act, ms));
  }

  #stopTimer(id: string): void {
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
  }
}

/** The note as the host holds it, ready to be written in. */
function draftOf(note: SavedNote): NoteDraft {
  const { kind, title, text, projects, tags, updatedAt } = note;
  const words = { id: String(note.id), kind, title, text, projects, tags };
  return onto({ ...words, sent: [], steps: {}, changedAt: updatedAt }, note);
}

const lists = new Map<string, NoteDrafts>();

/** The one keeper of a list's drafts in this window. */
export function noteDraftsFor(listKey: string): NoteDrafts {
  let drafts = lists.get(listKey);
  if (drafts === undefined) {
    drafts = new NoteDrafts(listKey);
    askBeforeClosing(drafts, listKey);
    lists.set(listKey, drafts);
  }
  return drafts;
}
