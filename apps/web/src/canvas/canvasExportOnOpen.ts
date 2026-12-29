import { useSyncExternalStore } from "react";

/**
 * An artifact asked to export while its Project was not the one this window
 * has open. The host exports only what the window reads, so the artifact is
 * opened first and its tab takes the ask up there. One ask stands at a time.
 */
let asked: string | undefined;
const listeners = new Set<() => void>();

export function askForExportOnOpen(canvasId: string | undefined): void {
  asked = canvasId;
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
