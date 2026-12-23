import {
  latestThreadRestChange,
  nextThreadRestChange,
  type ThreadRestUndoNotice,
} from "./threadRestRowActions";

/**
 * The one Undo notice this window shows. A newer change replaces it; a slower
 * reply to an older change, arriving after it, does not take its place. Only
 * code that loads with the first change reaches it, so the window's first
 * load does not carry it.
 */
let shown: ThreadRestUndoNotice | undefined;
let newest = 0;
let retiredThrough = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export const threadRestUndoStore = {
  /** A batch or a multi-step Undo must not continue on a different computer. */
  retired(sequence: number): boolean {
    return sequence <= retiredThrough;
  },
  offer(notice: ThreadRestUndoNotice): void {
    if (notice.sequence < newest || threadRestUndoStore.retired(notice.sequence)) return;
    newest = notice.sequence;
    shown = notice;
    emit();
  },
  dismiss(): void {
    if (shown === undefined) return;
    shown = undefined;
    emit();
  },
  /**
   * Ends every Undo asked for so far, shown or still waiting on its host's
   * answer. A change sent before the window moved to another host or closed
   * would otherwise offer, after the move, an Undo that runs the old host's
   * actions.
   */
  retire(): void {
    retiredThrough = latestThreadRestChange();
    threadRestUndoStore.dismiss();
  },
  current: (): ThreadRestUndoNotice | undefined => shown,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/**
 * Offers Undo for a change this window has just made and can put back whole by
 * itself, such as a reset of the person's own settings. A change the window
 * cannot reverse is asked about first instead.
 */
export function offerUndo(notice: Omit<ThreadRestUndoNotice, "sequence">): void {
  threadRestUndoStore.offer({ ...notice, sequence: nextThreadRestChange() });
}
