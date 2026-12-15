import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useComposerContextMeterScope } from "./composerContextMeterScope";

export type ReturnCompactionChoice = "compact" | "keep";

/** What the window remembers about the offer to compact on return, for one thread. */
interface ReturnCompactionMemory {
  /** The choice, for the offer it answered (thread and deadline). */
  readonly chosen?: { readonly key: string; readonly choice: ReturnCompactionChoice };
  /** Why the last "Compact first" sent the message with the full history. */
  readonly sentWithout?: string;
  /** A message waits behind the compaction it chose. */
  readonly waiting?: boolean;
}

// Kept here rather than in the composer scope so the first window load
// carries none of it: the notice and the send both read it by thread, and
// both load with the thread's composer.
const memories = new Map<string, ReturnCompactionMemory>();
const listeners = new Set<() => void>();
const NOTHING_REMEMBERED: ReturnCompactionMemory = {};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function remember(
  thread: string,
  change: (memory: ReturnCompactionMemory) => ReturnCompactionMemory,
): void {
  memories.set(thread, change(memories.get(thread) ?? NOTHING_REMEMBERED));
  for (const listener of listeners) listener();
}

/**
 * The offer to compact a Claude Code thread before the person's next message,
 * once its prompt cache has probably expired. The host decides whether the
 * thread qualifies; the window holds only the person's choice for the next
 * send, by thread, so the notice and the send share it.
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

/**
 * The offer for the thread this composer writes to. Only the visible pane's
 * composer offers it.
 */
export function useComposerReturnCompaction(): ComposerReturnCompaction {
  const scope = useComposerContextMeterScope();
  const compaction = scope.visible ? scope.compaction : undefined;
  const controller = compaction?.controller;
  const state = controller?.state;
  const thread = scope.subjectKey ?? "";
  const remembered = () => memories.get(thread) ?? NOTHING_REMEMBERED;
  // A composer rendered to a string (the adapters' markup tests) needs the
  // server snapshot too; without it React throws and nothing renders.
  const memory = useSyncExternalStore(subscribe, remembered, remembered);
  const expiresAt = state?.returnOffer?.cacheExpiresAt;
  const running = state?.latestCompaction?.status === "running";
  const offerKey = expiresAt === undefined ? undefined : `${thread}:${String(expiresAt)}`;
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (expiresAt === undefined) {
      setDue(false);
      return;
    }
    const wait = Date.parse(String(expiresAt)) - Date.now();
    setDue(wait <= 0);
    if (wait <= 0) return;
    // The host sent the deadline ahead of time, so the offer appears when it
    // passes without another read. It is at most an hour after the last turn.
    const timer = setTimeout(() => setDue(true), wait);
    return () => clearTimeout(timer);
  }, [expiresAt]);
  // A choice belongs to the offer it answered: a new offer starts at Compact first.
  const choice: ReturnCompactionChoice =
    memory.chosen !== undefined && memory.chosen.key === offerKey
      ? memory.chosen.choice
      : "compact";
  // The compaction a send waited behind; its failure is said in the notice.
  const latest = state?.latestCompaction;
  const names = compaction?.names;
  useEffect(() => {
    if (memory.waiting !== true || latest === undefined || latest.status === "running") return;
    remember(thread, ({ waiting: _, ...rest }) => rest);
    if (latest.status !== "failed" || names === undefined) return;
    // The wording loads with the context meter, outside the first bundle.
    void import("./sessionCompactionPresentation").then(({ compactionResultLine }) =>
      remember(thread, (current) => ({
        ...current,
        sentWithout: compactionResultLine(latest, names),
      })),
    );
  }, [latest, memory.waiting, names, thread]);

  const choose = useCallback(
    (next: ReturnCompactionChoice) => {
      if (offerKey !== undefined)
        remember(thread, (current) => ({ ...current, chosen: { key: offerKey, choice: next } }));
    },
    [offerKey, thread],
  );
  const offered = due && offerKey !== undefined && !running;
  const beforeSend = useCallback(
    async (canQueue: boolean): Promise<"compacting" | "send"> => {
      // The choice is for this send only.
      remember(thread, ({ waiting }) => (waiting === undefined ? {} : { waiting }));
      if (!offered || controller === undefined || choice === "keep" || !canQueue) return "send";
      const outcome = await controller.compactFirst();
      if (outcome === "started") {
        remember(thread, (current) => ({ ...current, waiting: true }));
        return "compacting";
      }
      const { compactFirstFailureLine } = await import("./sessionCompactionPresentation");
      const sentWithout = compactFirstFailureLine(outcome);
      remember(thread, (current) => ({ ...current, sentWithout }));
      return "send";
    },
    [choice, controller, offered, thread],
  );
  const said = memory.sentWithout;
  // Without a controller nothing is offered and every send goes at once.
  return useMemo(
    () => ({
      offered,
      choice,
      choose,
      beforeSend,
      ...(said === undefined ? {} : { sentWithout: said }),
    }),
    [beforeSend, choice, choose, offered, said],
  );
}
