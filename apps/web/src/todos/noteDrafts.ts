import type { SavedNote, SavedNoteKind, SavedNoteListView } from "@octant/contracts/saved-notes";
import { askBeforeClosing } from "./noteClosing";
import {
  commandFor,
  draftOf,
  holds,
  isEmpty,
  isOver,
  isSaved,
  knowingBoth,
  mayBeOnHost,
  mayRetitle,
  onto,
  remembered,
  sameWords,
  together,
  triesAfter,
  type HostNote,
  type NoteDraft,
  type NotePlaces,
  type NoteWords,
} from "./noteDraftModel";
import { NotePlacing } from "./notePlacing";
import type { SavedNotes } from "./savedNotes";
import { wordsToSave } from "./savedNoteModel";
import { StoredNoteDrafts, type NoteWindow } from "./storedNoteDrafts";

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
  /** This device's storage refused them, so they are in this window only. */
  readonly unstored: boolean;
}

/** What is known of one before the keeper adds where its words are. */
type Held = Omit<HeldNote, "saving" | "unstored">;

/** Puts one the host has where it belongs. The page says so when that fails. */
type PlaceOnHost = (id: string, places: Partial<NotePlaces>) => Promise<void>;

/** How long after the last key a text is saved without being left. */
const QUIET_MS = 10_000;

/** How long another window's words rest before they count as left there. It saves them well before. */
const LEFT_MS = 30_000;

/** Found on this device, written by another window or an earlier one. */
function foundHere(draft: NoteDraft, unsaved: boolean): Held {
  return { draft, unsaved, written: false, kept: false };
}

/** What of `held` is left once it no longer waits for a choice between two texts. */
function settledElsewhere({ elsewhere: _elsewhere, problem: _problem, ...held }: Held): Held {
  return held;
}

/**
 * What the person has written and the list host does not hold yet, for one list.
 * It outlives the page, so leaving the page still saves, and it is in this
 * device's storage from the first key, so a crash loses nothing.
 *
 * A window shows what the others write, and gives up words of its own only for a
 * text that was written on top of them. Where two were written apart, both are
 * kept and the person chooses. What another window wrote is never sent on its own.
 *
 * A save can be lost on its way back: the host has the words and this window
 * never hears of it. So what was sent is remembered with the draft, and is told
 * apart from words that really came from elsewhere. Only a secret the host hid
 * is not known again, and then the person is asked.
 */
export class NoteDrafts {
  /** This window among those that write, and how many changes it has made. */
  readonly #writer = crypto.randomUUID();
  #step = 0;
  readonly #stored: StoredNoteDrafts;
  readonly #listeners = new Set<() => void>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Those with a save under way, those to save again after it, and when each is over. */
  readonly #out = new Set<string>();
  readonly #again = new Set<string>();
  readonly #runs = new Map<string, Promise<void>>();
  #held: ReadonlyMap<string, HeldNote> = new Map();
  #change: SavedNotes["change"] | undefined;
  #canSend = false;
  #placeOnHost: PlaceOnHost | undefined;
  #seen: ReadonlyMap<string, SavedNote> = new Map();
  #seenView: SavedNoteListView | undefined;
  /** All that were in a list this window was shown, or are known to have been on the host. */
  readonly #ever = new Set<string>();
  /** Where those the host has were last put. */
  readonly placing = new NotePlacing();

  constructor(listKey: string, window: NoteWindow = globalThis) {
    this.#stored = new StoredNoteDrafts(listKey, this.#writer, window);
    // Followed while the page is closed too: another window may write, save and
    // go, and coming back here must neither show nor write over what it left.
    this.#stored.follow({ put: this.#hear, takenOut: this.#letGo });
    for (const id of this.#stored.ids()) {
      const [draft] = this.#stored.others(id);
      if (draft === undefined) continue;
      // The window that wrote it may be in the middle of it.
      const left = Date.now() - Date.parse(draft.changedAt) >= LEFT_MS;
      this.#set(id, this.#asked(foundHere(draft, left)));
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
  connect(change: SavedNotes["change"], canSend: boolean, placeOnHost: PlaceOnHost): void {
    this.#change = change;
    this.#canSend = canSend;
    this.#placeOnHost = placeOnHost;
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
    // Taken back to what was saved, it may have given way to what another window has.
    if (this.#held.get(id)?.written === true) this.#saveRested(id);
  }

  /**
   * The Projects and tags of a new one go with its first save, and after it where the host
   * may have it already. Those of one deleted elsewhere go with its words into the next.
   * False for one the host is known to have, unless some wait here.
   */
  place(id: string, places: Partial<NotePlaces>): boolean {
    const held = this.#held.get(id);
    if (held === undefined) return false;
    const { draft, elsewhere } = held;
    const known = elsewhere !== "deleted" && (draft.base !== undefined || this.#seen.has(id));
    const waiting = draft.placed !== undefined;
    if (known && !waiting) return false;
    const placed = waiting || mayBeOnHost(draft) ? { placed: { ...draft.placed, ...places } } : {};
    this.#put({ ...held, draft: this.#changed(draft, { ...places, ...placed }), written: true });
    return true;
  }

  /** The person went elsewhere: what was written is saved, and an empty one is let go. */
  leave(id: string): void {
    const held = this.#held.get(id);
    if (held === undefined || held.kept) return;
    const { draft } = held;
    if (isOver(draft)) this.#end(draft);
    else if (commandFor(draft) === undefined) this.#put({ ...held, unsaved: true });
    else this.settle(id);
  }

  /** Saves what was written since the last try: the window is no longer in front. */
  settle(id: string): void {
    if (this.#held.get(id)?.written === true) void this.save(id);
  }

  /** Over once all of it is answered, also what was written while an earlier save was out. */
  async save(id: string): Promise<void> {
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
    this.#seen = new Map(view.notes.map((note) => [String(note.id), note]));
    for (const id of this.#seen.keys()) this.#ever.add(id);
    for (const [id, held] of this.#held) {
      if (held.saving) continue;
      if (held.kept) {
        if (this.#seen.has(id)) this.#known(held.draft);
        else this.#set(id, undefined);
      } else this.#compare(id);
    }
  }

  /** The person keeps their words: on the version there is now, or as a new one. */
  keepMine(id: string): string {
    const held = this.#held.get(id);
    if (held === undefined) return id;
    const { base: _base, placed: _placed, ...words } = held.draft;
    const note = this.#seen.get(id);
    // Chosen over what other windows wrote, so it takes the place of that too.
    const steps = this.#stored
      .others(id)
      .reduce((all, theirs) => together(all, theirs.steps), words.steps);
    const draft: NoteDraft =
      held.elsewhere === "deleted"
        ? // A deleted one never comes back under its own name.
          { ...words, id: crypto.randomUUID(), sent: [] }
        : this.#changed(note === undefined ? held.draft : onto(held.draft, note), { steps });
    this.#put({ ...settledElsewhere(held), draft, unsaved: false, written: true });
    if (draft.id !== id) this.drop(id);
    void this.save(draft.id);
    return draft.id;
  }

  /** The person takes the other text. Where they put this one holds for that one too. */
  takeTheirs(id: string): void {
    const draft = this.#held.get(id)?.draft;
    this.drop(id);
    const theirs = this.#seen.get(id) ?? this.#held.get(id)?.draft;
    if (draft !== undefined && theirs !== undefined) this.#placeThere(draft, theirs);
  }

  /**
   * Its deletion failed, so what was being written in it is still there too, and is saved
   * unless it says not. What was written here since, or on top of it elsewhere, stays instead.
   */
  putBack(held: HeldNote): void {
    const { draft } = held;
    const last = ({ steps }: NoteDraft) =>
      Math.max(0, ...this.#ownLines(steps).map((line) => steps[line] ?? 0));
    const now = this.#held.get(draft.id)?.draft;
    const more = now !== undefined && !holds(draft, now);
    if (more && (last(now) > last(draft) || holds(now, draft))) return;
    this.#put({ ...held, written: held.written || !held.unsaved });
    this.#match(draft.id);
  }

  /** The person lets go of these words. */
  drop(id: string): void {
    const draft = this.#held.get(id)?.draft;
    if (draft !== undefined) this.#end({ ...draft, title: "", text: "" });
  }

  /**
   * The draft with a change made in this window. Each text has a line of its own
   * for them: one begun anew is not on top of the last one, which was let go of.
   */
  #changed(draft: NoteDraft, change: Partial<NoteDraft>): NoteDraft {
    this.#step += 1;
    const next = { ...draft, ...change, changedAt: new Date().toISOString() };
    const [line = `${this.#writer}/${String(this.#step)}`] = this.#ownLines(next.steps);
    return { ...next, steps: { ...next.steps, [line]: this.#step } };
  }

  #ownLines(steps: NoteDraft["steps"]): ReadonlyArray<string> {
    return Object.keys(steps).filter((line) => line.startsWith(this.#writer));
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
    if (!holds(now.draft, sent)) {
      // It was let go of, and another text was begun in its place: the answer is not about that one.
      this.#set(id, now, now.unstored);
      const view = outcome.status === "saved" ? outcome.view : list;
      return this.#compare(id, noteIn(view, id));
    }
    const { problem: _problem, ...answered } = now;
    if (outcome.status === "saved") return this.#keep(answered, sent, outcome.view);

    // What another window has written on top of it is for that one to save.
    const own = answered.written || holds(sent, answered.draft);
    const unsaved = answered.unsaved || own;
    if (outcome.status === "failed") {
      this.#put({ ...answered, unsaved });
      // A list that came while the save was out may hold it, or other words, or have lost it.
      return this.#compare(id);
    }
    const { reason, message } = outcome.refusal;
    const stale = reason === "changed-elsewhere" || reason === "not-found";
    // A new one that was changed elsewhere is on the host, which only its tries tell of.
    const there = reason === "changed-elsewhere" && answered.draft.base === undefined;
    const tries = there ? answered.draft.sent : triesAfter(answered.draft, sent);
    this.#put({
      ...answered,
      draft: { ...answered.draft, sent: tries },
      unsaved,
      ...(stale || !own ? {} : { problem: message }),
    });
    if (list !== undefined) this.reconcile(list);
    if (reason === "not-found") return this.#gone(id);
    // Without the list there is no telling whose words are there; the next try asks again.
    if (reason !== "changed-elsewhere" || list === undefined) return;
    this.#match(id);
    // They were its own, from a save whose answer was lost. What was written since goes on
    // top, but not what another window is in the middle of.
    const left = this.#held.get(id);
    if (!again || left === undefined || left.elsewhere !== undefined) return;
    if (left.written || holds(sent, left.draft)) await this.#send(left, false);
  }

  /** The host took `sent`. What was written since goes on top of it. */
  #keep(held: Held, sent: NoteDraft, view: SavedNoteListView | undefined): void {
    const { id } = sent;
    const note = noteIn(view, id);
    const whole = holds(sent, held.draft);
    // Not in this list: `sent` still knows the words when it comes.
    if (note === undefined) return whole ? this.drop(id) : this.#put(held);
    const { base } = held.draft;
    // Another window has saved more on top of it since.
    if (base !== undefined && base.version > note.version) return this.#put(held);
    const tries = whole ? [] : triesAfter(held.draft, sent);
    const answered = { ...held.draft, sent: tries };
    const draft = onto(whole || held.written ? this.#placeThere(answered, note) : answered, note);
    if ((whole || isSaved(draft)) && mayRetitle(draft, note))
      return this.#end({ ...draft, title: note.title, text: note.text });
    this.#put({ ...held, draft, unsaved: !whole && !held.written && held.unsaved });
  }

  /** What the host has of it, or that it is gone from there. While a save is out, its answer tells. */
  #compare(id: string, note: HostNote | undefined = this.#seen.get(id)): void {
    if (this.#out.has(id)) return;
    // A new one from another window may be younger than the list.
    if (note === undefined && this.#left(id)) this.#gone(id);
    else this.#match(id, note);
  }

  /** The draft beside what the host holds. Its own words are written on; others wait for the person. */
  #match(id: string, note: HostNote | undefined = this.#seen.get(id)): void {
    const held = this.#held.get(id);
    if (held === undefined || note === undefined || held.saving || held.kept) return;
    const { base, sent } = held.draft;
    // A save's answer is newer than a list read before it.
    if (base !== undefined && base.version > note.version) return;
    // Where it belongs is no part of the choice between two texts, so it does not wait for that.
    const own = this.#canSend && (held.written || held.unsaved);
    const placed = own && held.draft.placed !== undefined;
    const draft = placed ? this.#placeThere(held.draft, note) : held.draft;
    const wanted = sameWords(wordsToSave(draft.kind, draft), note);
    const lost = sent.some((words) => sameWords(words, note));
    if (!wanted && !lost && (base === undefined || !sameWords(base, note))) {
      if (isSaved(draft)) return this.#end(draft);
      const { projects, tags } = note;
      const asked = { unsaved: true, elsewhere: "changed" } as const;
      // Both texts are where the note was last put, also should it now be deleted.
      const there = { ...draft, projects, tags, ...held.draft.placed };
      const waits = { ...settledElsewhere(held), ...asked, draft: there };
      return placed ? this.#put(waits) : this.#set(id, waits, held.unstored);
    }
    const next = onto(draft, note);
    if (isSaved(next) && mayRetitle(draft, note))
      return this.#end({ ...next, title: note.title, text: note.text });
    const now = {
      ...(held.elsewhere === undefined ? held : settledElsewhere(held)),
      unsaved: held.unsaved && !isSaved(next),
    };
    if (isSaved(next) || base?.version !== note.version || placed)
      this.#put({ ...now, draft: next });
    else if (held.elsewhere !== undefined) this.#set(id, this.#asked(now), held.unstored);
  }

  /** The host had it, and has it no more. */
  #left(id: string): boolean {
    return this.#ever.has(id) && !this.#seen.has(id);
  }

  /** It is no longer on the host. What was written in it waits for the person. */
  #gone(id: string): void {
    // The last list may say otherwise, and is not asked again.
    this.#seen = new Map([...this.#seen].filter(([each]) => each !== id));
    this.#ever.add(id);
    const held = this.#held.get(id);
    if (held === undefined || held.elsewhere === "deleted") return;
    if (isOver(held.draft)) return this.drop(id);
    const asked = { unsaved: true, elsewhere: "deleted" } as const;
    this.#set(id, { ...settledElsewhere(held), ...asked }, held.unstored);
  }

  /**
   * Puts the other text where this one was put while its first save was out, or its answer
   * lost. In turn with what the person chooses after it. The window it was put there in
   * does so, or any once that one has left it, so none repeats an older choice.
   */
  #placeThere(
    { placed: { projects, tags } = {}, ...draft }: NoteDraft,
    there: NotePlaces,
  ): NoteDraft {
    const { id } = draft;
    const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
    const places = {
      ...(projects === undefined || same(projects, there.projects) ? {} : { projects }),
      ...(tags === undefined || same(tags, there.tags) ? {} : { tags }),
    };
    if (Object.keys(places).length > 0)
      this.placing.place(id, places, async (now) => {
        const shown = this.#held.get(id)?.draft;
        // What waits by then in a text that was written on top of this one is a later choice.
        if (shown?.placed !== undefined && holds(shown, draft)) return;
        if (!this.place(id, now)) await this.#placeOnHost?.(id, now);
      });
    return draft;
  }

  /** What this window now has of it, in storage too. */
  #put(held: Held): void {
    const { draft } = held;
    // One with nothing left to keep gives way to what another window has.
    if (isSaved(draft) && this.#asked(held) !== held) return this.#end(draft);
    this.#set(draft.id, this.#asked(held), !this.#stored.put(draft));
  }

  /** With the question which text stays, as long as another window has one that was written apart. */
  #asked(held: Held): Held {
    const { draft, elsewhere = "changed" } = held;
    const apart = (theirs: NoteDraft) => !holds(draft, theirs) && !holds(theirs, draft);
    return this.#stored.others(draft.id).some(apart) ? { ...held, unsaved: true, elsewhere } : held;
  }

  /** Saved or let go, for the other windows too. */
  #end(draft: NoteDraft): void {
    this.#stored.put(draft);
    this.#over(draft);
  }

  /** Nothing of it is left to keep. What another window wrote apart from it is shown in its place. */
  #over(draft: NoteDraft): void {
    const theirs = this.#stored.others(draft.id).find((each) => !holds(draft, each));
    if (theirs === undefined) this.#known(draft);
    else this.#take(theirs);
  }

  /** One that is saved is shown from here until the list on screen has it too. */
  #known(draft: NoteDraft): void {
    const listed = this.#seen.get(draft.id)?.version ?? 0;
    const more = !isEmpty(draft) && listed < (draft.base?.version ?? 0);
    const ahead = more && !this.#left(draft.id);
    this.#set(draft.id, ahead ? { ...foundHere(draft, false), kept: true } : undefined);
  }

  /** What another window made of it, in place of what this one had. */
  #take(theirs: NoteDraft): void {
    const { id } = theirs;
    const held = this.#held.get(id);
    // The same words, and only what the host has of them is news.
    const same = held !== undefined && !held.kept && holds(held.draft, theirs);
    const now = same
      ? { ...settledElsewhere(held), draft: knowingBoth(held.draft, theirs) }
      : foundHere(theirs, false);
    this.#set(id, this.#asked(now), same && held.unstored);
    this.#compare(id);
    if (!same) this.#waitFor(id);
  }

  /** Another window wrote apart from it, or what it wrote is over: is there still something to ask? */
  #weigh(id: string, held: HeldNote): void {
    const settled = { ...settledElsewhere(held), unsaved: false };
    this.#set(id, this.#asked(held.elsewhere === "changed" ? settled : held), held.unstored);
    this.#match(id);
  }

  /** The window that wrote it saves it. If that one is gone or cannot, this one offers to. */
  #waitFor(id: string): void {
    this.#rested(id, LEFT_MS, () => {
      const held = this.#held.get(id);
      if (held === undefined || held.kept) return;
      this.#set(id, { ...held, unsaved: true }, held.unstored);
      // Its words may be on the host, and only where it belongs be left to tell.
      this.#match(id);
    });
  }

  /**
   * Another window of this device wrote, saved or dropped one of the same list.
   * Its words are put in storage from here only on a later version of the host's,
   * so windows never answer each other without end.
   */
  readonly #hear = (theirs: NoteDraft): void => {
    const { id, base } = theirs;
    const held = this.#held.get(id);
    const older = held !== undefined && holds(held.draft, theirs);
    if (held === undefined || holds(theirs, held.draft) || (isOver(held.draft) && !older)) {
      // All that was written here is in it.
      const over = isOver(theirs);
      if (!older || over) this.#stored.takeOut(id);
      return over ? this.#over(theirs) : this.#take(theirs);
    }
    if (older) return;
    this.#weigh(id, held);
    // The host has it, which this window's list may not say yet. One that is gone stays so.
    if (base !== undefined && isSaved(theirs) && !this.#left(id))
      this.#match(id, { ...theirs, ...base });
  };

  /**
   * A window takes out what it had all of, or what is over, and says so first. So what
   * was written here since goes back, and what was shown of another window's goes.
   */
  readonly #letGo = (id: string, own: boolean): void => {
    const held = this.#held.get(id);
    if (held === undefined || held.unstored || isOver(held.draft)) return;
    const { draft } = held;
    if (this.#stored.has(id) || this.#stored.others(id).some((each) => holds(each, draft))) return;
    if (own) this.#set(id, held, !this.#stored.put(draft));
    else this.#set(id, undefined);
  };

  #set(id: string, held: Held | undefined, unstored = false): void {
    const before = this.#held.get(id);
    const next = new Map(this.#held);
    const saving = this.#out.has(id);
    if (held === undefined) next.delete(id);
    else next.set(id, { ...held, unstored, saving });
    this.#held = next;
    // Only what was written here is saved without being asked for, and not past a choice.
    // Once that is made, or a deletion has failed, it is saved like anything just written.
    // Of other words the page says that they are not saved, once they have rested.
    const open = held !== undefined && !held.kept && held.elsewhere === undefined;
    // So each has a wait of its own, and neither goes on from the other's.
    const timed = this.#timers.has(id) && before?.written === held?.written;
    if (!open || !timed) this.#stopTimer(id);
    if (!open || !held.written) this.#again.delete(id);
    if (open && !saving && !timed) {
      if (held.written) this.#saveRested(id);
      else if (!held.unsaved && !isOver(held.draft)) this.#waitFor(id);
    }
    for (const listener of this.#listeners) listener();
  }

  #saveRested(id: string): void {
    this.#rested(id, QUIET_MS, () => this.settle(id));
  }

  /** What to do once nothing more has come for a while. */
  #rested(id: string, ms: number, act: () => void): void {
    this.#stopTimer(id);
    const timer = setTimeout(() => {
      this.#timers.delete(id);
      act();
    }, ms);
    this.#timers.set(id, timer);
  }

  #stopTimer(id: string): void {
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
  }
}

function noteIn(view: SavedNoteListView | undefined, id: string): SavedNote | undefined {
  return view?.notes.find((note) => String(note.id) === id);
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
