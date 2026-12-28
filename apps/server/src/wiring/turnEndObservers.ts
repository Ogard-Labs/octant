import type { NativeHarnessTurnScope } from "../harness/nativeHarnessTurnObserver";
import type { TurnEndSummary } from "../metrics/turnEnd";

/**
 * Who hears a turn's end. Every turn ends, but only one its runtime settled
 * carries a summary: a folder turn whose runtime threw, and the Code and Chat
 * paths that end a turn before it settled, end it with none. What must end
 * with every turn (the agent's Browser recording) hears each end; what reads
 * the summary (compaction rules) hears only the ends that have one.
 */
export function createTurnEndObservers() {
  const everyEnd = new Set<(scope: NativeHarnessTurnScope) => void>();
  const summarizedEnd = new Set<(scope: NativeHarnessTurnScope, turn: TurnEndSummary) => void>();
  const notify = <Args extends ReadonlyArray<unknown>>(
    observers: ReadonlySet<(...args: Args) => void>,
    ...args: Args
  ) => {
    for (const observer of observers) {
      try {
        observer(...args);
      } catch {
        // One observer's failure must not keep the turn's end from the rest.
      }
    }
  };
  return {
    observeEveryEnd(observer: (scope: NativeHarnessTurnScope) => void): () => void {
      everyEnd.add(observer);
      return () => {
        everyEnd.delete(observer);
      };
    },
    observeSummarizedEnd(
      observer: (scope: NativeHarnessTurnScope, turn: TurnEndSummary) => void,
    ): () => void {
      summarizedEnd.add(observer);
      return () => {
        summarizedEnd.delete(observer);
      };
    },
    /**
     * A turn ended. Every-end observers hear it first, with or without a
     * summary; only then does a turn with no summary stop. The harness once
     * returned before this when a turn had no summary, and the agent's
     * recording outlived that turn. `withSummary` is the harness's own
     * summary-reading work, run before the summary's observers hear it.
     */
    ended(
      scope: NativeHarnessTurnScope,
      turn: TurnEndSummary | undefined,
      withSummary: (turn: TurnEndSummary) => void,
    ): void {
      notify(everyEnd, scope);
      if (turn === undefined) return;
      withSummary(turn);
      notify(summarizedEnd, scope, turn);
    },
  };
}
