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
 * An automation something outside Octant starts is the person's alone to set up,
 * and a device they paired at Full access is that person. So each mark also says
 * whether anyone else answered. An answer nobody vouches for counts as another's.
 *
 * Held in memory, per running turn: the mark names the turn it was made in
 * (a folder turn's request id, a checkout turn's operation id), so the next turn
 * starts unmarked. Nothing is journaled.
 */
export interface TurnsAnsweredElsewhere {
  /** Marks the thread's running turn; with no turn running nothing is marked. */
  readonly mark: MarkAnsweredElsewhere;
  /** Whether the thread's running turn was marked. */
  readonly answeredElsewhere: (threadId: string) => boolean;
  /** Whether anyone but the host's own person answered in the thread's running turn. */
  readonly answeredByAnother: (threadId: string) => boolean;
}

/**
 * Marks a thread's running turn as answered from outside a local window. `host-person`
 * is a device the person paired at Full access, as the route proved it.
 */
export type MarkAnsweredElsewhere = (threadId: string, answerer?: "host-person") => void;

export function createTurnsAnsweredElsewhere(
  runningTurn: (threadId: string) => string | undefined,
): TurnsAnsweredElsewhere {
  const marks = new Map<string, { readonly turn: string; readonly byAnother: boolean }>();
  const markOf = (threadId: string) => {
    const marked = marks.get(threadId);
    if (marked === undefined || marked.turn === runningTurn(threadId)) return marked;
    // The marked turn has ended; a later one starts unmarked.
    marks.delete(threadId);
    return undefined;
  };
  return {
    mark: (threadId, answerer) => {
      const turn = runningTurn(threadId);
      if (turn === undefined) return;
      const byAnother = answerer !== "host-person" || markOf(threadId)?.byAnother === true;
      marks.set(threadId, { turn, byAnother });
    },
    answeredElsewhere: (threadId) => markOf(threadId) !== undefined,
    answeredByAnother: (threadId) => markOf(threadId)?.byAnother === true,
  };
}
