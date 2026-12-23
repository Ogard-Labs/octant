import { useEffect, useRef } from "react";
import { AccessibilityInfo } from "react-native";
import { stoppedByPerson } from "@octant/domain/turn-outcome-words";
import { MOBILE_COPY } from "../../copy";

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
): TurnEnding | undefined {
  if (status === "completed") return "finished";
  if (status === "failed") return "failed";
  if (status === "cancelled" || stoppedByPerson({ status, text: text ?? "" })) return "stopped";
  return status === "interrupted" ? "interrupted" : undefined;
}

/**
 * Tells a screen reader that a turn began, ended or needs the person, on both
 * platforms through one call. Only a change of state is spoken: never the page
 * as it opens, another thread, the growing reply or the clock.
 */
export function useTurnAnnouncements(input: {
  readonly thread: string;
  /** Undefined until the thread has been read. */
  readonly live: boolean | undefined;
  readonly needsPerson: boolean;
  /** How the newest turn ended, once it has. */
  readonly ending: TurnEnding | undefined;
}): void {
  const { thread, live, needsPerson, ending } = input;
  const last = useRef<
    { readonly thread: string; readonly live: boolean; readonly needsPerson: boolean } | undefined
  >(undefined);
  useEffect(() => {
    // A read that is missing for a moment is not the end of a turn.
    if (live === undefined) {
      if (last.current?.thread !== thread) last.current = undefined;
      return;
    }
    const before = last.current?.thread === thread ? last.current : undefined;
    last.current = { thread, live, needsPerson };
    if (before === undefined) return;
    const said =
      before.live && !live
        ? ending === undefined
          ? undefined
          : ENDING_WORDS[ending]
        : live && needsPerson && !before.needsPerson
          ? MOBILE_COPY.needsAttention
          : live && !before.live
            ? MOBILE_COPY.working
            : undefined;
    if (said !== undefined) AccessibilityInfo.announceForAccessibility(said);
  }, [thread, live, needsPerson, ending]);
}
