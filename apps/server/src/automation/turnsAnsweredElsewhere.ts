import { principalAnswererKind, type ClientPrincipal } from "../clientPrincipal";

/**
 * Running turns that took an answer or input from someone other than a window
 * on this host: a paired device answering a question, a questionnaire, an
 * approval or the Plan block. A message a device sends into the turn is held
 * by the live turn itself (`LiveTurnRegistry.heldToDevice`).
 *
 * An agent's no-card finish wait is armed as its turn's own principal. A turn a
 * window started can still be fed by a phone, and the wait the agent then
 * proposes may carry that device's words. At Full access a device the person
 * paired at Full access is that person, so only an answer from any other device
 * keeps the card (maintainer decision, 2027-01-01). Below it every turn a device fed
 * keeps the card.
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

/**
 * Whether an agent's turn may arm a finish wait with no card. `principal` is who
 * the turn would arm it as: a live window, or the device that sent the turn when
 * the person paired it at Full access.
 */
export function turnArmsWaitUnasked(
  turn: {
    readonly threadId: string;
    readonly fullAccess: boolean;
    readonly principal: ClientPrincipal | undefined;
  },
  facts: Pick<TurnsAnsweredElsewhere, "answeredElsewhere" | "answeredByAnother"> & {
    readonly heldToDevice: (threadId: string) => boolean;
  },
): boolean {
  const { principal, threadId } = turn;
  if (principal === undefined || principalAnswererKind(principal) !== "host-person") return false;
  // Only a device the person paired at Full access can steer a turn, and not
  // into one above its own level, so a steered turn is the person's here.
  if (turn.fullAccess) return !facts.answeredByAnother(threadId);
  return (
    principal.kind === "local-window" &&
    !facts.answeredElsewhere(threadId) &&
    !facts.heldToDevice(threadId)
  );
}
