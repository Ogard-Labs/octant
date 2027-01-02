import type { NotePlaces } from "./noteDraftModel";

/** What is still to be answered once the host has answered for `places`. */
function without(asked: Partial<NotePlaces>, places: Partial<NotePlaces>): Partial<NotePlaces> {
  const { projects, tags } = asked;
  return {
    ...(projects === undefined || projects === places.projects ? {} : { projects }),
    ...(tags === undefined || tags === places.tags ? {} : { tags }),
  };
}

/**
 * Where the person last put each note, until the host answers. The host is told
 * one choice at a time, and until then the next one is made on the last. So two
 * picked quickly both stay, also with another note or page opened in between.
 */
export class NotePlacing {
  readonly #listeners = new Set<() => void>();
  readonly #last = new Map<string, Promise<void>>();
  #asked: ReadonlyMap<string, Partial<NotePlaces>> = new Map();

  readonly asked = (): ReadonlyMap<string, Partial<NotePlaces>> => this.#asked;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  place(
    id: string,
    places: Partial<NotePlaces>,
    send: (places: Partial<NotePlaces>) => Promise<unknown>,
  ): void {
    this.#set(id, { ...this.#asked.get(id), ...places });
    const last = (this.#last.get(id) ?? Promise.resolve())
      .then(() => send(places))
      .then(() => {
        this.#set(id, without(this.#asked.get(id) ?? {}, places));
        if (this.#last.get(id) === last) this.#last.delete(id);
      });
    this.#last.set(id, last);
  }

  #set(id: string, asked: Partial<NotePlaces>): void {
    const next = new Map(this.#asked).set(id, asked);
    if (Object.keys(asked).length === 0) next.delete(id);
    this.#asked = next;
    for (const listener of this.#listeners) listener();
  }
}
