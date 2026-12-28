/**
 * Running turns that took an answer or input from someone other than a window
 * on this host: a paired device answering a question, a questionnaire, an
 * approval or the Plan block. A message a device sends into the turn is held
 * by the live turn itself (`LiveTurnRegistry.heldToDevice`).
 *
 * An agent's no-card finish wait is armed as its turn's own window. A turn a
 * window started can still be fed by a phone, and the wait the agent then
 * proposes may carry that device's words, which a device not paired at Full
 * access could never have confirmed on the card. Such a turn keeps the card.
 *
 * Held in memory, per running turn: the mark names the turn it was made in
 * (a folder turn's request id, a checkout turn's operation id), so the next turn
 * starts unmarked. Nothing is journaled.
 */
export interface TurnsAnsweredElsewhere {
  /** Marks the thread's running turn; with no turn running nothing is marked. */
  readonly mark: (threadId: string) => void;
  /** Whether the thread's running turn was marked. */
  readonly answeredElsewhere: (threadId: string) => boolean;
}

export function createTurnsAnsweredElsewhere(
  runningTurn: (threadId: string) => string | undefined,
): TurnsAnsweredElsewhere {
  const marks = new Map<string, string>();
  return {
    mark: (threadId) => {
      const turn = runningTurn(threadId);
      if (turn !== undefined) marks.set(threadId, turn);
    },
    answeredElsewhere: (threadId) => {
      const marked = marks.get(threadId);
      if (marked === undefined) return false;
      if (marked === runningTurn(threadId)) return true;
      // The marked turn has ended; a later one starts unmarked.
      marks.delete(threadId);
      return false;
    },
  };
}
