import type { RemoteLiveStatusDelivery } from "@octant/contracts";

/**
 * What each computer last answered about this phone's live status, kept for
 * the app's session so a computer's page can say who starts its card. Nothing
 * is kept for a computer that has not answered, including one that predates
 * the answer.
 */
const answers = new Map<string, RemoteLiveStatusDelivery>();
const listeners = new Set<() => void>();

export const liveStatusStarts = {
  get(hostId: string): RemoteLiveStatusDelivery | undefined {
    return answers.get(hostId);
  },
  set(hostId: string, delivery: RemoteLiveStatusDelivery | undefined): void {
    if (answers.get(hostId) === delivery) return;
    if (delivery === undefined) answers.delete(hostId);
    else answers.set(hostId, delivery);
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
