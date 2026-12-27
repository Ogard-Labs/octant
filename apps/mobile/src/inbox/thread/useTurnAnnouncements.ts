import { useEffect, useRef } from "react";
import { AccessibilityInfo } from "react-native";
import { stoppedByPerson } from "@octant/domain/turn-outcome-words";
import { MOBILE_COPY } from "../../copy";
import { tShared } from "../../language/translate";

/** How a turn that is no longer running ended. */
export type TurnEnding = "finished" | "failed" | "interrupted" | "stopped";

const ENDING_WORDS: Readonly<Record<TurnEnding, string>> = {
  finished: MOBILE_COPY.turnFinishedSpoken,
  failed: MOBILE_COPY.turnFailedSpoken,
  interrupted: MOBILE_COPY.turnInterruptedSpoken,
  stopped: MOBILE_COPY.turnStoppedSpoken,
};

/** What a turn's recorded state says of its end, in any mode; undefined while it has none. */
export function turnEnding(
  status: string | undefined,
  text: string | undefined,
  stopRequested?: true,
): TurnEnding | undefined {
  if (status === "completed") return "finished";
  if (status === "failed") return "failed";
  if (status === "cancelled" || stoppedByPerson({ status, stopRequested, text: text ?? "" }))
    return "stopped";
  return status === "interrupted" ? "interrupted" : undefined;
}

/**
 * Numbers in the words count on (a retry's seconds, one subagent or several)
 * with no change of state.
 */
function stateOf(words: string | undefined): string | undefined {
  return words?.replace(/\d+ (\w+?)s?\b/g, "$1").replace(/\d+/g, "");
}

/**
 * Tells a screen reader what the pill over the composer says as it changes, and
 * how the turn ended, on both platforms through one call. Only a change of state
 * is spoken: never the page as it opens, another thread, the growing reply or a
 * clock. A thread out of sight keeps up without a word, so coming back to it
 * repeats nothing.
 */
export function useTurnAnnouncements(input: {
  readonly thread: string;
  readonly onScreen: boolean;
  /** Undefined until the thread has been read. */
  readonly live: boolean | undefined;
  /** What the pill says of the running turn; undefined while no pill is shown. */
  readonly words: string | undefined;
  /** How the newest turn ended, once it has. */
  readonly ending: TurnEnding | undefined;
}): void {
  const { thread, onScreen, live, words, ending } = input;
  const last = useRef<
    | {
        readonly thread: string;
        readonly live: boolean;
        readonly words: string | undefined;
      }
    | undefined
  >(undefined);
  useEffect(() => {
    // A read that is missing for a moment is not the end of a turn.
    if (live === undefined) {
      if (last.current?.thread !== thread) last.current = undefined;
      return;
    }
    const before = last.current?.thread === thread ? last.current : undefined;
    // A pill hidden while the computer is away comes back to what it said.
    last.current = { thread, live, words: live ? (words ?? before?.words) : undefined };
    if (before === undefined || !onScreen) return;
    const said =
      before.live && !live
        ? ending === undefined
          ? undefined
          : ENDING_WORDS[ending]
        : live && stateOf(words) !== stateOf(before.words)
          ? words
          : undefined;
    if (said !== undefined) AccessibilityInfo.announceForAccessibility(said);
  }, [thread, onScreen, live, words, ending]);
}

/**
 * Says a notice over the composer once as it appears or changes. A thread out
 * of sight keeps up without a word here too.
 */
export function useNoticeAnnouncement(words: string | undefined, onScreen: boolean): void {
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (last.current === words) return;
    last.current = words;
    if (onScreen && words !== undefined) AccessibilityInfo.announceForAccessibility(tShared(words));
  }, [onScreen, words]);
}
