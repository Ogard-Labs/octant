import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComposerCompaction } from "./composerContextMeterScope";

export type ReturnCompactionChoice = "compact" | "keep";

/**
 * The offer to compact a Claude Code thread before the person's next message,
 * once its prompt cache has probably expired. The host decides whether the
 * thread qualifies; this holds only the person's choice for the next send.
 */
export interface ComposerReturnCompaction {
  /** The host offers it and its estimated deadline has passed. */
  readonly offered: boolean;
  readonly choice: ReturnCompactionChoice;
  readonly choose: (choice: ReturnCompactionChoice) => void;
  /**
   * Why the last "Compact first" sent the message with the full history: the
   * host refused the compaction or it failed. Cleared by the next send.
   */
  readonly sentWithout?: string;
  /**
   * Called by a send that would otherwise go to the thread at once. Under
   * "Compact first" it starts the compaction and answers `compacting`: the
   * message then waits in the thread's queue, which the host holds until the
   * compaction ends. `canQueue` false (no queue to wait in) sends at once.
   */
  readonly beforeSend: (canQueue: boolean) => Promise<"compacting" | "send">;
}

export const NO_RETURN_COMPACTION: ComposerReturnCompaction = {
  offered: false,
  choice: "compact",
  choose: () => undefined,
  beforeSend: async () => "send",
};

/** The person's choice about the offer, kept for one send on one thread. */
export function useReturnCompaction(
  compaction: ComposerCompaction | undefined,
  subjectKey: string | undefined,
): ComposerReturnCompaction {
  const controller = compaction?.controller;
  const state = controller?.state;
  const expiresAt = state?.returnOffer?.cacheExpiresAt;
  const running = state?.latestCompaction?.status === "running";
  const offerKey = expiresAt === undefined ? undefined : `${subjectKey ?? ""}:${String(expiresAt)}`;
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (expiresAt === undefined) {
      setDue(false);
      return;
    }
    const wait = Date.parse(String(expiresAt)) - Date.now();
    if (wait <= 0) {
      setDue(true);
      return;
    }
    // The host sent the deadline ahead of time, so the offer appears when it
    // passes without another read.
    setDue(false);
    const timer = setTimeout(() => setDue(true), Math.min(wait, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [expiresAt]);
  // A choice belongs to the offer it answered: a new offer starts at Compact first.
  const [chosen, setChosen] = useState<{
    readonly key: string;
    readonly choice: ReturnCompactionChoice;
  }>();
  const choice: ReturnCompactionChoice =
    chosen !== undefined && chosen.key === offerKey ? chosen.choice : "compact";
  const [sentWithout, setSentWithout] = useState<{ readonly key: string; readonly text: string }>();
  // The compaction a send is waiting behind; its failure is said in the notice.
  const waitingFor = useRef<string | undefined>(undefined);
  const latest = state?.latestCompaction;
  const names = compaction?.names;
  useEffect(() => {
    if (waitingFor.current === undefined || latest === undefined || latest.status === "running")
      return;
    if (waitingFor.current !== (subjectKey ?? "")) return;
    waitingFor.current = undefined;
    if (latest.status !== "failed" || names === undefined) return;
    const key = subjectKey ?? "";
    // The wording loads with the context meter, outside the first bundle.
    void import("./sessionCompactionPresentation").then(({ compactionResultLine }) =>
      setSentWithout({ key, text: compactionResultLine(latest, names) }),
    );
  }, [latest, names, subjectKey]);

  const choose = useCallback(
    (next: ReturnCompactionChoice) => {
      if (offerKey !== undefined) setChosen({ key: offerKey, choice: next });
    },
    [offerKey],
  );
  const offered = due && offerKey !== undefined && !running;
  const beforeSend = useCallback(
    async (canQueue: boolean): Promise<"compacting" | "send"> => {
      setSentWithout(undefined);
      if (!offered || controller === undefined) return "send";
      // The choice is for this send only.
      setChosen(undefined);
      if (choice === "keep" || !canQueue) return "send";
      const outcome = await controller.compactFirst();
      if (outcome.kind === "started") {
        waitingFor.current = subjectKey ?? "";
        return "compacting";
      }
      const { refusalLine } = await import("./sessionCompactionPresentation");
      setSentWithout({
        key: subjectKey ?? "",
        text:
          outcome.kind === "refused"
            ? refusalLine(outcome.reason)
            : "Couldn't compact: this computer did not answer.",
      });
      return "send";
    },
    [choice, controller, offered, subjectKey],
  );
  const said =
    sentWithout === undefined || sentWithout.key !== (subjectKey ?? "")
      ? undefined
      : sentWithout.text;
  return useMemo(
    () =>
      controller === undefined
        ? NO_RETURN_COMPACTION
        : {
            offered,
            choice,
            choose,
            beforeSend,
            ...(said === undefined ? {} : { sentWithout: said }),
          },
    [beforeSend, choice, choose, controller, offered, said],
  );
}
