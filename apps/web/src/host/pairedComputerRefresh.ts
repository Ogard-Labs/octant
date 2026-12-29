import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import { pairedComputerNavigation, type PairedNavigation } from "./pairedComputerNavigation";

export interface PairedRefreshSubscriber {
  /** Cadence in milliseconds for this consumer's passive visible refreshes. */
  readonly intervalMs: number;
  /**
   * Deterministic order when multiple consumers refresh together so sidebar and
   * To-dos share an eligible in-flight navigation read on the same tick.
   */
  readonly order: number;
  /** Called right before a scheduled or visibility-resumed refresh starts. */
  readonly onRefreshStarted?: () => void;
  /** Optional host filter so placement-only subscribers never bind unneeded hosts. */
  readonly wantsHost?: (hostId: string) => boolean;
  /** Run an immediate sync (`tick: false`) or a scheduled refresh (`tick: true`). */
  readonly sync: (input: { readonly tick: boolean; readonly retryHostId?: string }) => void;
}

export interface PairedRefreshSubscription {
  /** Reconcile host sessions and run this consumer without disturbing others. */
  readonly sync: (retryHostId?: string) => void;
  /** Remove this consumer; releases all shared timers and listeners once none remain. */
  readonly unsubscribe: () => void;
}

interface SubscriberEntry {
  readonly subscriber: PairedRefreshSubscriber;
  nextDueAt: number;
}

/**
 * One passive-refresh owner per active `HostFederationTransports` instance.
 *
 * Owns the single transport subscription, visibility-aware polling timer,
 * online recovery listener and per-host session invalidation shared by the
 * sidebar/Inbox (`usePairedComputerReads`) and To-dos/placement
 * (`useRemoteTodoProjects`). Each consumer retains its own cadence, projections
 * and demand filters; removing the last consumer releases every timer and
 * listener.
 */
export class PairedComputerRefreshOwner {
  readonly #transports: HostFederationTransports;
  readonly #subscribers = new Set<SubscriberEntry>();
  readonly #readers = new Map<string, PairedNavigation>();
  #unsubscribeTransports: (() => void) | undefined;
  #stopInterval: (() => void) | undefined;
  #activeCadenceMs: number | undefined;
  #onlineBound = false;
  #hidden = !documentIsVisible();

  constructor(transports: HostFederationTransports) {
    this.#transports = transports;
  }

  subscribe(
    subscriber: PairedRefreshSubscriber,
    options: { readonly initialTick: boolean },
  ): PairedRefreshSubscription {
    const now = Date.now();
    const entry: SubscriberEntry = {
      subscriber,
      nextDueAt: now + subscriber.intervalMs,
    };
    const wasEmpty = this.#subscribers.size === 0;
    this.#subscribers.add(entry);
    if (wasEmpty) {
      this.#hidden = !documentIsVisible();
      this.#unsubscribeTransports = this.#transports.subscribe?.(() => this.#handleTransport());
      if (typeof window !== "undefined") {
        window.addEventListener("online", this.#handleOnline);
        this.#onlineBound = true;
      }
    }
    this.#updateSchedule();
    this.#reconcileHosts();
    const visible = documentIsVisible();
    if (options.initialTick && visible) {
      subscriber.onRefreshStarted?.();
      subscriber.sync({ tick: true });
    } else {
      subscriber.sync({ tick: false });
    }
    return {
      sync: (retryHostId?: string) => {
        if (!this.#subscribers.has(entry)) return;
        this.#reconcileHosts();
        subscriber.sync(retryHostId === undefined ? { tick: false } : { tick: false, retryHostId });
      },
      unsubscribe: () => {
        if (!this.#subscribers.delete(entry)) return;
        if (this.#subscribers.size === 0) {
          this.#teardown();
        } else {
          this.#updateSchedule();
        }
      },
    };
  }

  readonly #handleOnline = (): void => {
    if (!documentIsVisible() || this.#subscribers.size === 0) return;
    this.#runScheduled(true);
  };

  #handleTransport(): void {
    if (this.#subscribers.size === 0) return;
    this.#reconcileHosts();
    for (const entry of this.#ordered()) {
      entry.subscriber.sync({ tick: false });
    }
  }

  #reconcileHosts(): void {
    const listed = new Set<string>();
    const wanted = (hostId: string): boolean => {
      for (const entry of this.#subscribers) {
        if (entry.subscriber.wantsHost === undefined || entry.subscriber.wantsHost(hostId)) {
          return true;
        }
      }
      return false;
    };
    for (const slot of this.#transports.list()) {
      if (slot.kind !== "remote") continue;
      const { hostId, bridge } = slot;
      listed.add(hostId);
      const previous = this.#readers.get(hostId);
      if (!wanted(hostId) && previous === undefined) continue;
      const hasSession =
        slot.state.kind === "ready" &&
        bridge !== undefined &&
        (typeof bridge.connection !== "function" || bridge.connection()?.session() !== undefined);
      const candidate = hasSession ? pairedComputerNavigation(bridge) : undefined;
      const reader = candidate !== undefined && candidate.isCurrent(slot) ? candidate : undefined;
      if (previous !== reader) {
        if (previous !== undefined && !previous.isCurrent(slot)) {
          previous.invalidate();
        } else if (previous !== undefined && reader === undefined) {
          previous.invalidate();
        } else if (previous !== undefined && reader !== undefined) {
          previous.invalidate();
        }
        if (reader === undefined) this.#readers.delete(hostId);
        else this.#readers.set(hostId, reader);
      } else if (reader !== undefined && !wanted(hostId)) {
        // Host stays healthy, only demand narrowed: drop tracking without invalidating its session.
        this.#readers.delete(hostId);
      }
    }
    for (const [hostId, reader] of this.#readers) {
      if (!listed.has(hostId)) {
        reader.invalidate();
        this.#readers.delete(hostId);
      }
    }
  }

  #runScheduled(forceAll: boolean): void {
    if (!documentIsVisible() || this.#subscribers.size === 0) return;
    this.#reconcileHosts();
    const now = Date.now();
    for (const entry of this.#ordered()) {
      if (!forceAll && now < entry.nextDueAt) continue;
      entry.nextDueAt = now + entry.subscriber.intervalMs;
      entry.subscriber.onRefreshStarted?.();
      entry.subscriber.sync({ tick: true });
    }
  }

  #ordered(): ReadonlyArray<SubscriberEntry> {
    return [...this.#subscribers].sort((a, b) => a.subscriber.order - b.subscriber.order);
  }

  #updateSchedule(): void {
    let nextCadence: number | undefined;
    for (const entry of this.#subscribers) {
      nextCadence =
        nextCadence === undefined
          ? entry.subscriber.intervalMs
          : Math.min(nextCadence, entry.subscriber.intervalMs);
    }
    if (nextCadence === this.#activeCadenceMs) return;
    this.#stopInterval?.();
    this.#stopInterval = undefined;
    this.#activeCadenceMs = nextCadence;
    if (nextCadence === undefined) return;
    this.#stopInterval = scheduleVisibleInterval(
      () => {
        const resumed = this.#hidden;
        this.#hidden = false;
        this.#runScheduled(resumed);
      },
      nextCadence,
      {
        onHidden: () => {
          this.#hidden = true;
        },
      },
    );
  }

  #teardown(): void {
    this.#stopInterval?.();
    this.#stopInterval = undefined;
    this.#activeCadenceMs = undefined;
    this.#unsubscribeTransports?.();
    this.#unsubscribeTransports = undefined;
    if (this.#onlineBound && typeof window !== "undefined") {
      window.removeEventListener("online", this.#handleOnline);
      this.#onlineBound = false;
    }
    this.#readers.clear();
  }
}

const owners = new WeakMap<HostFederationTransports, PairedComputerRefreshOwner>();

export function pairedComputerRefreshOwner(
  transports: HostFederationTransports,
): PairedComputerRefreshOwner {
  let owner = owners.get(transports);
  if (owner === undefined) {
    owner = new PairedComputerRefreshOwner(transports);
    owners.set(transports, owner);
  }
  return owner;
}
