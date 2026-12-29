import {
  mergeAllHostsReadModels,
  readHostContribution,
  type FederatedReadItem,
  type HostReadModelCache,
  type HostReadModelContribution,
} from "@octant/client-runtime/host-federation-merged-reads";
import type {
  FederatedHostTransportSlot,
  HostFederationTransports,
} from "@octant/client-runtime/host-federation-transports";
import {
  isPairedComputerAsk,
  pairedComputerReadItems,
} from "@octant/client-runtime/paired-computer-reads";
import { useCallback, useEffect, useRef, useState } from "react";
import { documentIsVisible } from "../polling/documentVisibility";
import { samePollingData } from "../polling/samePollingData";
import { pairedComputerNavigation } from "./pairedComputerNavigation";
import { pairedComputerRefreshOwner } from "./pairedComputerRefresh";

/** Often enough that a thread started elsewhere shows up while the person looks, rarely enough for a paired session. */
const REFRESH_MS = 15_000;

export interface PairedReadFailure {
  readonly hostId: string;
  readonly computer: string;
}

interface PairedReads {
  readonly items: readonly FederatedReadItem[];
  readonly failures: readonly PairedReadFailure[];
}

const EMPTY: PairedReads = { items: [], failures: [] };

/**
 * Every paired computer's checkout threads and asks, for this window's lists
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
}) {
  const { transports, cache, onChange } = input;
  const onRefreshStarted = useRef(input.onRefreshStarted);
  onRefreshStarted.current = input.onRefreshStarted;
  const [reads, setReads] = useState(EMPTY);
  const lastReads = useRef(EMPTY);
  const retryRef = useRef<((hostId: string) => void) | undefined>(undefined);
  const retry = useCallback((hostId: string) => retryRef.current?.(hostId), []);
  useEffect(() => {
    if (transports === undefined || cache === undefined) {
      lastReads.current = EMPTY;
      setReads(EMPTY);
      return;
    }
    // A reconnect replaces just that computer's reader, even when its bridge
    // survives. A slow computer never blocks the other lists or the run monitor.
    type Reader = ReturnType<typeof pairedComputerNavigation>;
    interface Projection {
      readonly input: Awaited<ReturnType<Reader["forSidebar"]>>;
      readonly output: HostReadModelContribution;
    }
    const current = new Map<string, Reader>();
    const projected = new WeakMap<Reader, Projection>();
    const pending = new Set<Reader>();
    const disconnect = (hostId: string) => {
      const reader = current.get(hostId);
      if (!reader) return;
      reader.invalidate();
      projected.delete(reader);
      current.delete(hostId);
    };
    const listed = new Set<string>();
    const failures = new Map<string, PairedReadFailure>();
    const publish = () => {
      // A removed pairing can still have a cache row while the host lifecycle
      // finishes clearing it. Never publish that row in a new list.
      const { items } = mergeAllHostsReadModels(
        cache.list().filter((host) => listed.has(host.hostId)),
      );
      const next = { items, failures: [...failures.values()] };
      if (samePollingData(lastReads.current, next)) return;
      lastReads.current = next;
      setReads(next);
      onChange?.();
    };
    const read = async (slot: FederatedHostTransportSlot, reader: Reader) => {
      const { hostId } = slot;
      if (pending.has(reader)) return;
      pending.add(reader);
      const isCurrent = () =>
        current.get(hostId) === reader && reader.isCurrent(transports.get(hostId));
      try {
        const sidebar = await reader.forSidebar();
        if (!isCurrent()) return;
        // Empty deltas retain their decoded tables. If the independent Inbox
        // answer also matches, there is no need to rebuild every thread row.
        // A disconnect, failure or external cache change invalidates the result.
        const last = projected.get(reader);
        if (
          last &&
          last.output === cache.get(hostId) &&
          last.output.hostDisplayName === slot.displayName &&
          last.input.navigation.threads === sidebar.navigation.threads &&
          last.input.navigation.runtime === sidebar.navigation.runtime &&
          last.input.navigation.activity === sidebar.navigation.activity &&
          last.input.requestStatus === sidebar.requestStatus &&
          samePollingData(last.input.pendingRequests, sidebar.pendingRequests)
        )
          return;
        const requestsUnavailable = sidebar.requestStatus === "unavailable";
        const contribution = await readHostContribution(slot, async () =>
          pairedComputerReadItems({ hostId, ...sidebar }),
        );
        if (!isCurrent()) return;
        const previous = cache.get(hostId);
        // Only the thread list answered. Keep its live status and mark cached
        // requests read-only, including across repeated failed refreshes.
        const stale = requestsUnavailable
          ? (previous?.items ?? []).filter(isPairedComputerAsk).map((item) => ({
              ...item,
              freshness: "stale" as const,
              readOnly: true,
            }))
          : [];
        const next = stale.length
          ? { ...contribution, items: [...contribution.items, ...stale] }
          : contribution;
        const changed =
          requestsUnavailable !== failures.has(hostId) || !samePollingData(previous, next);
        if (requestsUnavailable) failures.set(hostId, { hostId, computer: slot.displayName });
        else failures.delete(hostId);
        if (changed) cache.put(next);
        const output = cache.get(hostId);
        if (output) projected.set(reader, { input: sidebar, output });
        if (!changed) return;
      } catch {
        if (!isCurrent()) return;
        projected.delete(reader);
        failures.set(hostId, { hostId, computer: slot.displayName });
        cache.markStale(hostId);
      } finally {
        pending.delete(reader);
        // Renewal during a read can replace the session without a transport
        // update. Bind its reader now instead of keeping the old authority.
        if (current.get(hostId) === reader && !reader.isCurrent(transports.get(hostId)))
          sync(false);
      }
      publish();
    };
    let initial = true;
    const sync = (tick: boolean, retryHostId?: string) => {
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
          disconnect(hostId);
          // On retry, keep the previous warning until the new session answers.
          if ((!reader || !visible) && failures.delete(hostId)) changed = true;
          if (cache.get(hostId)?.freshness === "ready") {
            cache.markStale(hostId);
            changed = true;
          }
        }
        if (!reader || !visible || (!tick && bound && hostId !== retryHostId)) continue;
        current.set(hostId, reader);
        void read(slot, reader);
      }
      for (const hostId of current.keys()) {
        if (!listed.has(hostId)) {
          disconnect(hostId);
          failures.delete(hostId);
          changed = true;
        }
      }
      if (changed) publish();
    };
    const subscription = pairedComputerRefreshOwner(transports).subscribe(
      {
        intervalMs: REFRESH_MS,
        order: 0,
        onRefreshStarted: () => onRefreshStarted.current?.(),
        sync: ({ tick, retryHostId }) => sync(tick, retryHostId),
      },
      { initialTick: true },
    );
    retryRef.current = (hostId) => {
      // Resolve the current session even if the transport stayed ready.
      if (failures.has(hostId) && documentIsVisible()) subscription.sync(hostId);
    };
    return () => {
      current.clear();
      retryRef.current = undefined;
      subscription.unsubscribe();
    };
  }, [transports, cache, onChange]);
  return { ...reads, retry };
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
