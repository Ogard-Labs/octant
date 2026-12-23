import { useMemo, useSyncExternalStore } from "react";
import type { NativeHarnessFollowUpPreview } from "@octant/contracts";

type Starts = ReadonlyArray<NativeHarnessFollowUpPreview>;

/**
 * Suggestions whose start was never answered, held in this process's memory
 * only, one reply's for each thread. The answer is usually lost with the
 * connection, and the panel is drawn anew once that is back. The computer then
 * lists the suggestion as used, so nothing else leads back to it.
 */
const held = new Map<string, { readonly turnId: string; readonly starts: Starts }>();
const listeners = new Set<() => void>();
const NONE: Starts = [];

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUnconfirmedFollowUps(hostId: string, threadId: string, turnId: string) {
  const store = useMemo(() => {
    const thread = JSON.stringify([hostId, threadId]);
    const read = (): Starts => {
      const last = held.get(thread);
      return last?.turnId === turnId ? last.starts : NONE;
    };
    const write = (starts: Starts) => {
      if (starts.length === 0) held.delete(thread);
      else held.set(thread, { turnId, starts });
      for (const listener of listeners) listener();
    };
    return {
      read,
      add: (start: NativeHarnessFollowUpPreview) => write([...read(), start]),
      remove: (start: NativeHarnessFollowUpPreview) =>
        write(read().filter((other) => other.suggestion.id !== start.suggestion.id)),
    };
  }, [hostId, threadId, turnId]);
  const starts = useSyncExternalStore(subscribe, store.read);
  return { starts, add: store.add, remove: store.remove };
}
