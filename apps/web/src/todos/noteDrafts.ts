import {
  decodeSavedNoteCommand,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNote,
  type SavedNoteCommand,
  type SavedNoteKind,
  type SavedNoteListView,
} from "@octant/contracts/saved-notes";
import type { TodoProjectLink } from "@octant/contracts/todos";
import type { SavedNotes } from "./savedNotes";
import { wordsToSave } from "./savedNoteModel";

export interface NoteWords {
  readonly title: string;
  readonly text: string;
}

/** A note or prompt as written on this device and not yet kept by the list host. */
export interface NoteDraft extends NoteWords {
  readonly id: string;
  readonly kind: SavedNoteKind;
  /** Where one the host has never had belongs; a kept one's are set on the host at once. */
  readonly projects: ReadonlyArray<TodoProjectLink>;
  readonly tags: ReadonlyArray<string>;
  /** What the host held when the writing began; absent for one it has never had. */
  readonly base?: NoteWords & { readonly version: number };
  readonly changedAt: string;
}

export interface HeldNote {
  readonly draft: NoteDraft;
  /** A save failed, was refused or could not be sent, or an earlier window left this. */
  readonly unsaved: boolean;
  /** Why the host refused it, in its own words. */
  readonly problem?: string;
  /** What another device did to it meanwhile. Nothing is saved until the person chooses. */
  readonly elsewhere?: "changed" | "deleted";
  readonly saving: boolean;
  /** Written in this window since the last try, so leaving it saves it. */
  readonly written: boolean;
  /** The host has these words; they wait only for the list on screen to hold them too. */
  readonly kept: boolean;
}

/** How long after the last key a text is saved without being left. */
const QUIET_MS = 10_000;

const STORAGE = "octant.notes.unsaved.v1";

function sameWords(one: NoteWords, other: NoteWords): boolean {
  return one.title === other.title && one.text === other.text;
}

function isEmpty(draft: NoteWords): boolean {
  return draft.title.trim() === "" && draft.text.trim() === "";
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

/** What of `held` is left once it no longer waits for a choice between two devices. */
function settledElsewhere({ elsewhere: _elsewhere, problem: _problem, ...held }: HeldNote) {
  return held;
}

/**
 * What the person has written and the list host does not hold yet, for one list.
 * It outlives the page, so leaving the page still saves, and it is on this
 * device's disk from the first key, so a crash loses nothing. Words another
 * window left behind are shown and never sent on their own.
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
  #seen: ReadonlyMap<string, SavedNote> | undefined;
  #seenView: SavedNoteListView | undefined;

  constructor(listKey: string) {
    this.#prefix = `${STORAGE}:${listKey}:`;
    try {
      const { localStorage } = globalThis;
      const found = new Map<string, HeldNote>();
      for (let at = 0; at < localStorage.length; at += 1) {
        const key = localStorage.key(at);
        if (key === null || !key.startsWith(this.#prefix)) continue;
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
    if (this.#listeners.size === 0) globalThis.addEventListener("storage", this.#follow);
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) globalThis.removeEventListener("storage", this.#follow);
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
      if (draft.kind === kind && draft.base === undefined && isEmpty(draft)) return draft.id;
    }
    const id = crypto.randomUUID();
    const changedAt = new Date().toISOString();
    this.#put({
      draft: { id, kind, title: "", text: "", projects: [], tags: [], changedAt },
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
    if (held === undefined && note === undefined) return;
    const draft: NoteDraft =
      held?.draft ??
      (() => {
        const { kind, title, text, version, updatedAt } = note as SavedNote;
        return {
          id,
          kind,
          title,
          text,
          projects: [],
          tags: [],
          base: { title, text, version },
          changedAt: updatedAt,
        };
      })();
    // Typed and taken back: there is nothing to save, and nothing to keep.
    if (held?.saving !== true && draft.base !== undefined && sameWords(words, draft.base)) {
      if (held?.elsewhere === undefined) return this.drop(id);
    }
    this.#put({
      ...(held ?? { saving: false }),
      draft: { ...draft, ...words, changedAt: new Date().toISOString() },
      unsaved: held?.unsaved === true || !this.#canSend,
      written: true,
      kept: false,
    });
    this.#rest(id);
  }

  /** The Projects and tags of one the host has never had; they go with its first save. */
  place(id: string, places: Partial<Pick<NoteDraft, "projects" | "tags">>): void {
    const held = this.#held.get(id);
    if (held !== undefined) this.#put({ ...held, draft: { ...held.draft, ...places } });
  }

  /** The person went elsewhere: what was written is saved, and an empty one is gone. */
  leave(id: string): void {
    const held = this.#held.get(id);
    if (held === undefined || held.kept) return;
    if (isEmpty(held.draft)) return this.drop(id);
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
    const { draft } = held;
    if (draft.base !== undefined && sameWords(wordsToSave(draft.kind, draft), draft.base))
      return this.drop(id);
    const command = commandFor(draft);
    if (command === undefined) {
      // Nothing to send yet; the page says what is missing.
      if (!isEmpty(draft)) this.#put({ ...held, written: false });
      return;
    }
    if (!this.#canSend || this.#change === undefined) {
      this.#put({ ...held, unsaved: true, written: false });
      return;
    }
    this.#put({ ...held, saving: true, written: false });
    const outcome = await this.#change(command);
    const now = this.#held.get(id);
    if (now === undefined) return;
    const { problem: _problem, ...rest } = now;
    if (outcome.status === "saved") {
      this.#keep(rest, draft, outcome.view);
    } else if (outcome.status === "refused" && outcome.refusal.reason === "changed-elsewhere") {
      this.#put({ ...rest, saving: false, elsewhere: "changed" });
    } else {
      this.#put({
        ...rest,
        saving: false,
        unsaved: true,
        ...(outcome.status === "refused" ? { problem: outcome.refusal.message } : {}),
      });
    }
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
      if (held.kept) {
        this.drop(id);
        continue;
      }
      const note = this.#seen.get(id);
      const { base } = held.draft;
      if (note === undefined) {
        if (base !== undefined && held.elsewhere !== "deleted") {
          // Kept after all, it belongs where the deleted one did.
          const { projects, tags } = before?.get(id) ?? held.draft;
          this.#put({ ...held, draft: { ...held.draft, projects, tags }, elsewhere: "deleted" });
        }
      } else if (sameWords(wordsToSave(held.draft.kind, held.draft), note)) {
        // The host has it after all: its answer was lost, or it was written twice.
        if (sameWords(held.draft, note)) this.drop(id);
        else this.#put({ ...settledElsewhere(held), draft: onto(held.draft, note) });
      } else if (base === undefined || sameWords(base, note)) {
        if (base?.version !== note.version) this.#put({ ...held, draft: onto(held.draft, note) });
      } else if (held.elsewhere !== "changed") {
        this.#stopTimer(id);
        this.#put({ ...held, elsewhere: "changed" });
      }
    }
  }

  /** The person keeps their words: on the version there is now, or as a new one. */
  keepMine(id: string): string {
    const held = this.#held.get(id);
    if (held === undefined) return id;
    const note = this.#seen?.get(id);
    const { base: _base, ...words } = held.draft;
    if (note !== undefined) {
      this.#put({ ...settledElsewhere(held), draft: onto(words, note) });
      void this.save(id);
      return id;
    }
    // A deleted one never comes back under its own name.
    const next = crypto.randomUUID();
    this.drop(id);
    this.#put({ ...settledElsewhere(held), draft: { ...words, id: next } });
    void this.save(next);
    return next;
  }

  drop(id: string): void {
    this.#stopTimer(id);
    this.#again.delete(id);
    if (!this.#held.has(id)) return;
    const next = new Map(this.#held);
    next.delete(id);
    this.#forget(id);
    this.#show(next);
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
      if (untouched) return this.drop(id);
      const { base } = sent;
      this.#put({
        ...held,
        draft: {
          ...held.draft,
          ...(base === undefined
            ? {}
            : { base: { ...wordsToSave(sent.kind, sent), version: base.version } }),
        },
        saving: false,
      });
      return;
    }
    // Placed again while its first save was out.
    if (sent.base === undefined) this.#placeAgain(sent, held.draft);
    // Only the spaces a title ends in differ: the person may be about to go on.
    const spacesOnly = sameWords(wordsToSave(sent.kind, sent), note) && !sameWords(sent, note);
    const kept = untouched && !(spacesOnly && sent.title.trim() !== "");
    if (kept && view === this.#seenView) return this.drop(id);
    this.#put({
      ...held,
      draft: {
        ...onto(held.draft, note),
        ...(kept ? { title: note.title, text: note.text } : {}),
      },
      saving: false,
      unsaved: false,
      written: !untouched,
      kept,
    });
    if (!untouched) this.#rest(id);
  }

  #placeAgain(sent: NoteDraft, now: NoteDraft): void {
    const noteId = sent.id;
    const { projects, tags } = now;
    if (projects !== sent.projects)
      void this.#change?.(
        decodeSavedNoteCommand({ kind: "set-saved-note-projects", noteId, projects }),
      );
    if (tags !== sent.tags)
      void this.#change?.(decodeSavedNoteCommand({ kind: "set-saved-note-tags", noteId, tags }));
  }

  #put(held: HeldNote): void {
    const { draft } = held;
    const next = new Map(this.#held);
    next.set(draft.id, held);
    if (held.kept || isEmpty(draft)) this.#forget(draft.id);
    else {
      try {
        globalThis.localStorage.setItem(this.#prefix + draft.id, JSON.stringify(draft));
      } catch {
        // Storage refused: the words stay for this window's life.
      }
    }
    this.#show(next);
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
    if (event.key === null || !event.key.startsWith(this.#prefix)) return;
    const id = event.key.slice(this.#prefix.length);
    const held = this.#held.get(id);
    if (held !== undefined && (held.written || held.saving || held.kept)) return;
    const draft = draftFrom(event.newValue);
    const next = new Map(this.#held);
    if (draft === undefined) next.delete(id);
    else next.set(id, leftBehind(draft));
    this.#show(next);
  };
}

/** Found on this device, written by another window or an earlier one. */
function leftBehind(draft: NoteDraft): HeldNote {
  return { draft, unsaved: true, saving: false, written: false, kept: false };
}

/** The draft as an edit of the note the host now holds. */
function onto(draft: NoteDraft, { title, text, version }: SavedNote): NoteDraft {
  return { ...draft, base: { title, text, version } };
}

const lists = new Map<string, NoteDrafts>();

/** The one keeper of a list's drafts in this window. */
export function noteDraftsFor(listKey: string): NoteDrafts {
  let drafts = lists.get(listKey);
  if (drafts === undefined) {
    drafts = new NoteDrafts(listKey);
    lists.set(listKey, drafts);
  }
  return drafts;
}
