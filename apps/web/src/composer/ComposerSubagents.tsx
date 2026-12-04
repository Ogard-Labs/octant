import { createContext, useContext, type ReactNode } from "react";

/**
 * What the thread around this composer keeps inside it, none of which asks:
 * its active subagents and finished ones awaiting review, and a harness
 * lead's notes and restart notice. What asks the person stands in the stack
 * above the composer instead (`ThreadAsksContext`).
 *
 * The composer is where the person works on the thread, so live delegated
 * work reads there rather than in a strip above the transcript, which sat
 * detached from anything the person was doing. The pane supplies the content;
 * the composer only gives it a place, so it knows nothing about how subagents
 * are read or controlled.
 */
export const ComposerSubagentsContext = createContext<ReactNode>(null);

export interface ComposerWaitingRowState {
  readonly visible: boolean;
  readonly setVisible: (visible: boolean) => void;
}

/**
 * Lets the unified waiting row tell the composer's agents card when it is
 * showing so the folded card yields its "Waiting on…" line to plain counts.
 */
export const ComposerWaitingRowContext = createContext<ComposerWaitingRowState | undefined>(
  undefined,
);

export function ComposerSubagents() {
  return <>{useContext(ComposerSubagentsContext)}</>;
}
