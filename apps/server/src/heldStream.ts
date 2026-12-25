import { HELD_STREAM_MEDIA_TYPE } from "@octant/contracts";

/**
 * How long a held stream says nothing before it sends a blank line. A reader
 * skips the line, and learns from it that this computer is still there while a
 * tool runs for minutes: a phone gives up on a computer it has not heard from
 * for 15 seconds.
 */
export const HELD_STREAM_BLANK_LINE_MS = 5_000;

/**
 * How many blank lines in a row a held stream sends before it ends. The lines
 * also keep a connection open that the reader lost without a word, so nothing
 * else would end its stream for as long as the thread is quiet. A reader that
 * is still there opens it again at once.
 */
export const MAX_HELD_STREAM_BLANK_LINES = 60;

/** How many streams one reader holds on one thing: its own, and one just replaced. */
const MAX_HELD_STREAMS_PER_READER = 2;

/**
 * Whether an Accept header asks for a held stream. The name may stand beside
 * any other type, so a reader can say in one header what else it takes. A type
 * refused with `q=0` is not asked for.
 */
export function heldStreamAccepted(accept: string | null): boolean {
  return (accept ?? "").split(",").some((range) => {
    const [name = "", ...parameters] = range.split(";").map((part) => part.trim().toLowerCase());
    return (
      name === HELD_STREAM_MEDIA_TYPE &&
      !parameters.some((parameter) => /^q=0(\.0*)?$/.test(parameter))
    );
  });
}

export interface HeldStreamPlace {
  /** Aborts once the reader has opened newer streams in this one's place. */
  readonly replaced: AbortSignal;
  /** Gives the place back; the stream has ended. */
  readonly leave: () => void;
}

/**
 * The held streams readers have open. A phone that changes network loses its
 * connection without this computer hearing of it, and opens another stream a
 * few seconds later. The lost one would keep its place among the thread's
 * readers for minutes, and a few of them would shut everyone else out, so a
 * reader's newer streams end its oldest.
 */
export class HeldStreamReaders {
  readonly #open = new Map<string, AbortController[]>();

  /** Takes a place for a reader on one thing, both named by `key`. */
  join(key: string): HeldStreamPlace {
    const place = new AbortController();
    const open = [...(this.#open.get(key) ?? []), place];
    this.#open.set(key, open.slice(-MAX_HELD_STREAMS_PER_READER));
    for (const older of open.slice(0, -MAX_HELD_STREAMS_PER_READER)) older.abort();
    return {
      replaced: place.signal,
      leave: () => {
        const left = (this.#open.get(key) ?? []).filter((each) => each !== place);
        if (left.length === 0) this.#open.delete(key);
        else this.#open.set(key, left);
      },
    };
  }
}

/**
 * Reads one value after another and answers `undefined` when none came within
 * the limit, or once the signal aborts. The read is still under way then, and
 * the next call waits for that same one: a second would lose the value the
 * first brings. Each read is listened to once, however many limits pass during
 * it, so a stream that stays quiet for days holds no more than a busy one.
 */
export function readsWithin<T>(
  iterator: AsyncIterator<T>,
  signal: AbortSignal,
): (limitMs: number | undefined) => Promise<IteratorResult<T> | undefined> {
  let underWay = false;
  let take: (() => IteratorResult<T>) | undefined;
  let wake: () => void = () => undefined;
  signal.addEventListener("abort", () => wake(), { once: true });
  const settle = (outcome: () => IteratorResult<T>) => {
    take = outcome;
    wake();
  };
  return async (limitMs) => {
    if (!underWay) {
      underWay = true;
      iterator.next().then(
        (result) => settle(() => result),
        (error: unknown) =>
          settle(() => {
            throw error;
          }),
      );
    }
    if (take === undefined && !signal.aborted) {
      await new Promise<void>((resolve) => {
        const timer = limitMs === undefined ? undefined : setTimeout(resolve, limitMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    const outcome = take;
    if (outcome === undefined) return undefined;
    take = undefined;
    underWay = false;
    return outcome();
  };
}
