import {
  mergeAllHostsReadModels,
  readHostContribution,
  type FederatedReadItem,
  type HostReadModelCache,
} from "@octant/client-runtime/host-federation-merged-reads";
import type {
  FederatedHostTransportSlot,
  HostFederationTransports,
} from "@octant/client-runtime/host-federation-transports";
import { useEffect, useRef, useState } from "react";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import { samePollingData } from "../polling/samePollingData";
import { pairedComputerNavigation } from "./pairedComputerNavigation";

/** Often enough that a thread started elsewhere shows up while the person looks, rarely enough for a paired session. */
const REFRESH_MS = 15_000;

/**
 * Every paired computer's Code threads and asks, for this window's lists
 * (maintainer request, 2026-11-19). This computer's own rows come from its own
 * controllers, so only paired computers are read. A computer that stops
 * answering keeps its last rows, marked stale and read-only, and one host's
 * failure never clears another's.
 */
export function usePairedComputerReads(input: {
  readonly transports: HostFederationTransports | undefined;
  readonly cache: HostReadModelCache | undefined;
  readonly onChange?: () => void;
  /**
   * Called as each refresh starts, before any computer answers, so a reader
   * that asks each computer on its own does not wait for the slowest one.
   */
  readonly onRefreshStarted?: () => void;
}): ReadonlyArray<FederatedReadItem> {
  const { transports, cache, onChange } = input;
  const onRefreshStarted = useRef(input.onRefreshStarted);
  onRefreshStarted.current = input.onRefreshStarted;
  const [items, setItems] = useState<ReadonlyArray<FederatedReadItem>>([]);
  const lastItemsRef = useRef<ReadonlyArray<FederatedReadItem>>(items);
  useEffect(() => {
    if (transports === undefined || cache === undefined) return;
    // A reconnect replaces just that computer's reader, even when its bridge
    // survives. A slow computer never blocks the other lists or the run monitor.
    type Reader = ReturnType<typeof pairedComputerNavigation>;
    const current = new Map<string, Reader>();
    const pending = new Set<Reader>();
    const listed = new Set<string>();
    const publish = () => {
      // A removed pairing can still have a cache row while the host lifecycle
      // finishes clearing it. Never publish that row in a new list.
      const next = mergeAllHostsReadModels(
        cache.list().filter((host) => listed.has(host.hostId)),
      ).items;
      if (samePollingData(lastItemsRef.current, next)) return;
      lastItemsRef.current = next;
      setItems(next);
      onChange?.();
    };
    const read = async (slot: FederatedHostTransportSlot, reader: Reader) => {
      const { hostId, bridge } = slot;
      if (!bridge || pending.has(reader)) return;
      pending.add(reader);
      const isCurrent = () => {
        if (current.get(hostId) !== reader) return false;
        const live = transports.get(hostId);
        return (
          live?.state.kind === "ready" &&
          live.bridge === bridge &&
          pairedComputerNavigation(bridge) === reader
        );
      };
      try {
        const contribution = await readHostContribution(slot, () => reader.forSidebar(hostId));
        if (!isCurrent() || samePollingData(cache.get(hostId), contribution)) return;
        cache.put(contribution);
      } catch {
        if (!isCurrent()) return;
        cache.markStale(hostId);
      } finally {
        pending.delete(reader);
      }
      publish();
    };
    let initial = true;
    const sync = (tick: boolean) => {
      let changed = initial || !tick;
      initial = false;
      listed.clear();
      const visible = documentIsVisible();
      for (const slot of transports.list()) {
        if (slot.kind !== "remote") continue;
        const { hostId, bridge } = slot;
        listed.add(hostId);
        const reader =
          slot.state.kind === "ready" && bridge?.connection()?.session()
            ? pairedComputerNavigation(bridge)
            : undefined;
        const bound = reader !== undefined && current.get(hostId) === reader;
        if (!bound) {
          // An inherited row stays read-only until this session has answered.
          // Invalidate on disconnect or replacement even in a hidden window.
          current.delete(hostId);
          if (cache.get(hostId)?.freshness === "ready") {
            cache.markStale(hostId);
            changed = true;
          }
        }
        if (!reader || !visible || (!tick && bound)) continue;
        current.set(hostId, reader);
        void read(slot, reader);
      }
      for (const hostId of current.keys()) {
        if (!listed.has(hostId)) {
          current.delete(hostId);
          changed = true;
        }
      }
      if (changed) publish();
    };
    const unsubscribe = transports.subscribe(() => sync(false));
    if (!documentIsVisible()) sync(false);
    const stop = scheduleVisibleInterval(
      () => {
        onRefreshStarted.current?.();
        sync(true);
      },
      REFRESH_MS,
      { runImmediately: true },
    );
    return () => {
      current.clear();
      unsubscribe();
      stop();
    };
  }, [transports, cache, onChange]);
  return items;
}

/** A count of refreshes started, read where it is needed rather than rendered from the shell. */
export interface RefreshTicks {
  readonly tick: () => void;
  readonly read: () => number;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createRefreshTicks(): RefreshTicks {
  let count = 0;
  const listeners = new Set<() => void>();
  return {
    tick: () => {
      count += 1;
      for (const listener of listeners) listener();
    },
    read: () => count,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
