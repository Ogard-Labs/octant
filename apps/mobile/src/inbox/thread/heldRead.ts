import { AppState } from "react-native";
import { watchForSilence } from "./silence";

/**
 * How long a computer that waits for news holds a read, at the least. It holds
 * a Code read for five seconds and a Chat stream for eight, so one that ended
 * empty after this long was itself the wait, and the next may follow at once.
 */
const HELD_READ_MS = 4_000;

/** One read the computer keeps open while a turn runs. */
export interface HeldRead {
  /** Ends the read: the thread was left, the app left the front, or nothing was heard. */
  readonly signal: AbortSignal;
  /** Tell it each time anything arrives, a blank line too. */
  readonly heard: () => void;
  /** Why the phone gave the read up itself, if it did. */
  readonly gaveUp: () => "background" | "silent" | undefined;
  /** Whether the computer kept it open for as long as it waits for news. */
  readonly wasHeld: () => boolean;
  /** How long it has been open. */
  readonly openForMs: () => number;
  /**
   * Whether something came after the answer had begun, so the computer was in
   * reach through it: an answer that only opened may be all that arrived.
   */
  readonly wasAlive: () => boolean;
  /** Give the read up; what it brought stays. */
  readonly end: () => void;
  readonly close: () => void;
}

/**
 * Watches one held read. The system stops a connection behind an app that left
 * the front without telling anyone, so the read is given up there and opened
 * again on return, and a connection that died without a word is given up after
 * the silence limit. Every way out needs `close`.
 */
export function openHeldRead(signal: AbortSignal): HeldRead {
  const read = new AbortController();
  const openedAt = Date.now();
  let heardAt = openedAt;
  let gaveUp: "background" | "silent" | undefined;
  const giveUp = (why: "background" | "silent") => {
    gaveUp ??= why;
    read.abort();
  };
  const end = () => read.abort();
  if (signal.aborted) end();
  else signal.addEventListener("abort", end, { once: true });
  const subscription =
    typeof AppState?.addEventListener === "function"
      ? AppState.addEventListener("change", (next) => {
          if (next !== "active") giveUp("background");
        })
      : undefined;
  if (AppState.currentState !== "active") giveUp("background");
  const silence = watchForSilence(() => giveUp("silent"));
  return {
    signal: read.signal,
    heard: () => {
      heardAt = Date.now();
      silence.heard();
    },
    gaveUp: () => gaveUp,
    wasHeld: () => Date.now() - openedAt >= HELD_READ_MS,
    openForMs: () => Date.now() - openedAt,
    wasAlive: () => heardAt - openedAt >= HELD_READ_MS,
    end,
    close: () => {
      silence.stop();
      subscription?.remove();
      signal.removeEventListener("abort", end);
    },
  };
}
