import { useSyncExternalStore } from "react";

/**
 * Where the Environment card stands. The focused thread pane offers its own
 * place, under its header at its right edge, so the card floats over the
 * thread it describes. The shell keeps a place at the stage's top-right corner
 * for a window with no thread pane in focus. Each hands itself over when it
 * mounts; the dock draws the card (it knows the thread's Environment and the
 * shelf) and portals it to the thread's place, else the shell's. With neither
 * (a pane or a dock rendered by itself) the card stays where the dock draws it.
 */
let shellHost: HTMLElement | null = null;

/**
 * Sent when one of the card's rows opens a tool in the thread's own pane (Git,
 * a pull request). A card that covers that pane gives way, or the tool opens
 * unseen under it.
 */
export const PANE_TOOL_OPENED_EVENT = "octant-pane-tool-opened";

/**
 * Sent when the person opens a tool in the side panel from outside its bar, as
 * a row of the card does (Changes opens Review). Where the card stands in the
 * panel's column in place of the tools, it gives way, as it does to a tab.
 */
export const PANEL_TOOL_OPENED_EVENT = "octant-panel-tool-opened";

/**
 * Sent when the person asks to move the thread to another computer from
 * outside Environment (the thread's menu, the palette, the composer's notice).
 * The move's controls stand in the folder row's fold, so the panel opens the
 * fold and hands them the keyboard.
 */
export const THREAD_MOVE_ASKED_EVENT = "octant-thread-move-asked";

/** Only the active composer for this thread can claim the request. Frozen
 * threads and windows without the card still open recovery in Environment. */
export const INLINE_MOVE_EVENT = "octant-inline-move";
export function requestInlineMove(threadId: string) {
  return !window.dispatchEvent(
    new CustomEvent(INLINE_MOVE_EVENT, { detail: threadId, cancelable: true }),
  );
}

/**
 * Sent up from one of the card's rows when Escape is pressed there. The rows
 * belong to the thread's page and only stand in the card, so their keys reach
 * the card's own handler in some of its places and not in others.
 */
export const ENVIRONMENT_DISMISS_EVENT = "octant-environment-dismiss";

/**
 * Whether Escape pressed here belongs to a form in the card. Closing the card
 * would take what the person has typed with it, also from a button that stands
 * beside the field.
 */
export function escapeStaysInForm(target: Element): boolean {
  return target.closest("form, input, textarea, select, [contenteditable='true']") !== null;
}

let threadHost: HTMLElement | null = null;
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

/** The shell's own ref callback for the card's place at the stage's corner. */
export function setEnvironmentCardHost(next: HTMLElement | null): void {
  if (shellHost === next) return;
  shellHost = next;
  changed();
}

/**
 * The focused thread pane's ref callback for the card's place over the thread.
 * Its cleanup lets go only of its own element: when focus moves between panes
 * the newly focused pane may have taken the place already.
 */
export function holdThreadEnvironmentCardHost(
  element: HTMLElement | null,
): (() => void) | undefined {
  if (element === null) return undefined;
  threadHost = element;
  changed();
  return () => {
    if (threadHost !== element) return;
    threadHost = null;
    changed();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The card's place: over the focused thread, else the shell's, else null. */
export function useEnvironmentCardHost(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => threadHost ?? shellHost,
    () => null,
  );
}
