import { draftFrom, holds, isOver, knowingBoth, type NoteDraft } from "./noteDraftModel";
import { NOTE_DRAFTS_STORAGE } from "./noteDraftStorage";

/** The window the drafts are in, with the storage it shares with the other windows of this device. */
export interface NoteWindow {
  readonly localStorage: Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
  addEventListener(type: "storage", listener: (event: StorageEvent) => void): void;
}

/**
 * The drafts of one list in this device's storage. Each window has a place of its
 * own there for each note, so none writes over another's words. It takes another's
 * out only where all of it is in what it puts in its own.
 */
export class StoredNoteDrafts {
  readonly #prefix: string;
  readonly #writer: string;
  readonly #window: NoteWindow;
  /** The notes this window has words of here, by its own account. */
  readonly #own = new Set<string>();

  constructor(listKey: string, writer: string, window: NoteWindow) {
    this.#prefix = `${NOTE_DRAFTS_STORAGE}${listKey}:`;
    this.#writer = writer;
    this.#window = window;
  }

  /**
   * Tells what another window puts in its place, and when it takes one out. By then
   * this window's may have gone too, so that is told of every note it has words of.
   */
  follow(hear: {
    readonly put: (theirs: NoteDraft) => void;
    readonly takenOut: (id: string, own: boolean) => void;
  }): void {
    this.#window.addEventListener("storage", ({ key, newValue }) => {
      if (!key?.startsWith(this.#prefix)) return;
      const [id = ""] = key.slice(this.#prefix.length).split(":");
      if (newValue === null) return hear.takenOut(id, this.#own.has(id));
      const theirs = draftFrom(newValue);
      // This window may have taken it out again before it hears of it.
      if (theirs !== undefined && (isOver(theirs) || this.#there(key))) hear.put(theirs);
    });
  }

  /** The notes another window has words of. */
  ids(): ReadonlySet<string> {
    return new Set(this.#theirs().map(([, { id }]) => id));
  }

  /** The texts other windows have of a note that none was written on top of, the last one first. */
  others(id: string): ReadonlyArray<NoteDraft> {
    const all = this.#theirs(id).map(([, draft]) => draft);
    const texts: Array<NoteDraft> = [];
    for (const one of all) {
      if (all.some((each) => holds(each, one) && !holds(one, each))) continue;
      const at = texts.findIndex((each) => holds(each, one));
      const same = texts[at];
      if (same === undefined) texts.push(one);
      else texts[at] = knowingBoth(same, one);
    }
    return texts
      .filter((draft) => !isOver(draft))
      .sort((one, other) => other.changedAt.localeCompare(one.changedAt));
  }

  /** This window has words of it here. */
  has(id: string): boolean {
    return this.#there(this.#key(id));
  }

  #there(key: string): boolean {
    try {
      return this.#window.localStorage.getItem(key) !== null;
    } catch {
      return false;
    }
  }

  /**
   * False where words that should be here are not. What the draft was written on
   * top of is taken out. One with nothing left to keep is put here a last time
   * before it goes too, so the other windows learn whether it was saved or dropped.
   */
  put(draft: NoteDraft): boolean {
    const own = this.#key(draft.id);
    const over = isOver(draft);
    const older = this.#theirs(draft.id)
      .filter(([, theirs]) => holds(draft, theirs) && (over || !holds(theirs, draft)))
      .map(([key]) => key);
    if (!over) {
      if (!this.#store(own, draft)) return false;
      this.#own.add(draft.id);
      for (const key of older) this.#remove(key);
      return true;
    }
    this.#own.delete(draft.id);
    if (older.length === 0 && !this.has(draft.id)) return true;
    // Where there is no room for saved words, there may be for saying that they are over.
    const { base: _base, ...rest } = draft;
    const said = this.#store(own, draft) || this.#store(own, { ...rest, title: "", text: "" });
    // A window that is not told why its words went would put them back, again and again.
    for (const key of said ? [...older, own] : [own]) this.#remove(key);
    return true;
  }

  /** All this window wrote is in what another one has, or is over. */
  takeOut(id: string): void {
    this.#own.delete(id);
    this.#remove(this.#key(id));
  }

  #store(key: string, draft: NoteDraft): boolean {
    try {
      this.#window.localStorage.setItem(key, JSON.stringify(draft));
      return true;
    } catch {
      return false;
    }
  }

  #remove(key: string): void {
    try {
      this.#window.localStorage.removeItem(key);
    } catch {
      // No storage here, so nothing is in it.
    }
  }

  #key(id: string): string {
    return `${this.#prefix}${id}:${this.#writer}`;
  }

  /** What the other windows have here, with the key of each: of one note, or of all. */
  #theirs(id = ""): ReadonlyArray<readonly [key: string, draft: NoteDraft]> {
    const found: Array<readonly [string, NoteDraft]> = [];
    try {
      const { localStorage } = this.#window;
      for (let at = 0; at < localStorage.length; at += 1) {
        const key = localStorage.key(at);
        if (!key?.startsWith(this.#prefix + id) || key.endsWith(this.#writer)) continue;
        const draft = draftFrom(localStorage.getItem(key));
        if (draft !== undefined) found.push([key, draft]);
      }
    } catch {
      // No storage here: what is written stays for this window's life.
    }
    return found;
  }
}
