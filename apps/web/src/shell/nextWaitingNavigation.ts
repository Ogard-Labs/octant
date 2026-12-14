/**
 * Where the window opens the next thread that needs the person, for a surface
 * that sends first and moves on afterwards. The shell registers the same jump
 * the Jump to the next waiting thread chord runs, so both follow one order.
 */
let opener: (() => boolean) | undefined;

export function registerNextWaitingOpener(open: () => boolean): () => void {
  opener = open;
  return () => {
    if (opener === open) opener = undefined;
  };
}

/** Opens the next waiting thread; false when none waits or the shell has not said how. */
export function openNextWaitingThread(): boolean {
  return opener?.() ?? false;
}
