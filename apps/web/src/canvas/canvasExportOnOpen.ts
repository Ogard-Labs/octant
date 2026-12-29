import { useSyncExternalStore } from "react";

/**
 * An artifact asked to export while its Project was not the one this window
 * has open. The host exports only what the window reads, so the artifact is
 * opened first and its tab takes the ask up there. One ask stands at a time,
 * and only while the artifact may still be loading: one that never loads would
 * otherwise open the dialog, unasked, the next time it does.
 */
let asked: string | undefined;
let lapse: ReturnType<typeof setTimeout> | undefined;
const ASK_STANDS_MS = 15_000;
const listeners = new Set<() => void>();

export function askForExportOnOpen(canvasId: string | undefined): void {
  clearTimeout(lapse);
  asked = canvasId;
  if (canvasId !== undefined)
    lapse = setTimeout(() => askForExportOnOpen(undefined), ASK_STANDS_MS);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether this artifact's tab should open its Export dialog now. */
export function useExportOnOpen(canvasId: string): boolean {
  return useSyncExternalStore(subscribe, () => asked === canvasId);
}
