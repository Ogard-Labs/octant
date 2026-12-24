import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";

type Scope = Parameters<CanvasClient["threadReferenceCards"]>[0];
type Cards = ReadonlyArray<CanvasThreadReferenceCard>;
type Listener = (cards: Cards | undefined) => void;

interface CardRead {
  readonly listeners: Set<Listener>;
  refreshKey?: number;
  pending?: ReturnType<CanvasClient["threadReferenceCards"]>;
  cards?: Cards;
}

const reads = new WeakMap<CanvasClient, Map<string, CardRead>>();

/**
 * The dock and transcript can mount in either order. Share the current read
 * only while that scope is on screen. The transcript owns the turn counter,
 * so a settled turn can supersede a slow opening read for both surfaces.
 */
export function watchThreadCanvasCards(
  client: CanvasClient,
  scope: Scope,
  refreshKey: number | undefined,
  receive: Listener,
): () => void {
  const key = JSON.stringify([scope.mode, scope.projectId, scope.threadId]);
  const scopes = reads.get(client) ?? new Map<string, CardRead>();
  reads.set(client, scopes);
  const read: CardRead = scopes.get(key) ?? { listeners: new Set() };
  scopes.set(key, read);
  read.listeners.add(receive);
  const refresh =
    refreshKey !== undefined && read.refreshKey !== undefined && refreshKey !== read.refreshKey;
  if (refreshKey !== undefined) read.refreshKey = refreshKey;

  if (refresh || (read.pending === undefined && read.cards === undefined)) {
    delete read.cards;
    const pending = client.threadReferenceCards(scope);
    read.pending = pending;
    const finish = (cards: Cards | undefined) => {
      if (read.pending !== pending) return;
      delete read.pending;
      if (cards !== undefined) read.cards = cards;
      for (const listener of read.listeners) listener(cards);
    };
    void pending.then(
      ({ cards }) => finish(cards),
      () => finish(undefined),
    );
  } else if (read.cards !== undefined) {
    receive(read.cards);
  }

  return () => {
    read.listeners.delete(receive);
    if (read.listeners.size === 0) scopes.delete(key);
  };
}
