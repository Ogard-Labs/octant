// The codes a failed connection to another host carries on its way to a view:
// its stage and outcome, the relay mark, and the failure itself. The
// diagnosis a person reads (stage labels, next steps, the scrubbed error
// detail and the report) lives in `hostConnectionDiagnosis`, which only the
// views that show a failure load, so every window's first load stays small.

/** The stages of a connection to another host, in the order they run. */
export type HostConnectionStage =
  /** The name resolved, and to a private LAN or Tailscale address. */
  | "address"
  /** The address answered. */
  | "reach"
  /** The hub's relay carried the connection (relay route only). */
  | "relay"
  /** The TLS handshake finished and the served key passed the stored trust. */
  | "certificate"
  /** The host's signed hello proved it is the host this device paired with. */
  | "identity"
  /** The host accepted this device and issued a session. */
  | "session";

export type HostConnectionRoute = "direct" | "relay";

/** A stage and the outcome code that stopped it, as it crosses a process boundary. */
export interface HostConnectionFailure {
  readonly stage: HostConnectionStage;
  readonly reason: string;
}

export type HostAddressClass = "lan-private" | "tailscale" | "name" | "other" | "unknown";

/** One route of a host that was tried and failed, as it crosses a process boundary. */
export interface HostRouteFailure {
  readonly route: HostConnectionRoute;
  readonly addressClass: HostAddressClass;
  /** Absent where the transport cannot tell which step failed. */
  readonly failure?: HostConnectionFailure;
}

/**
 * A connection attempt that failed, as a session keeps it until a view
 * diagnoses it: the failure itself and the origin it dialled. Never sent
 * anywhere; the view scrubs every address and name before showing any of it.
 */
export interface FailedHostConnection {
  readonly error: unknown;
  readonly origin?: string;
}

/**
 * A transport failure reported from another process (the desktop's main
 * process carries the window's requests to other computers), keeping the
 * stage it stopped at. Like the platform `fetch`, it is a `TypeError`.
 */
export class HostTransportFailed extends TypeError {
  readonly failure: HostConnectionFailure | undefined;

  constructor(message: string, failure: HostConnectionFailure | undefined) {
    super(message);
    this.name = "HostTransportFailed";
    this.failure = failure;
  }
}

/** What carries a connection to a computer that no direct address reaches. */
export type HostRelay = "connect" | "entrance";

const CARRIED_BY_RELAY = new WeakMap<object, HostRelay | undefined>();

/**
 * Marks a response, or a failure, that came through a relay, so a diagnosis
 * of what follows names the relay route rather than a direct one whose dial
 * had in fact failed. A later mark that does not know which relay it was
 * leaves the name an earlier one gave.
 */
export function markCarriedByRelay<T extends object>(value: T, relay?: HostRelay): T {
  CARRIED_BY_RELAY.set(value, relay ?? CARRIED_BY_RELAY.get(value));
  return value;
}

/** Which relay carried it, where that was said; undefined also for what came directly. */
export function hostRelayOf(value: unknown): HostRelay | undefined {
  return typeof value === "object" && value !== null ? CARRIED_BY_RELAY.get(value) : undefined;
}

export function carriedByRelay(value: unknown): boolean {
  return typeof value === "object" && value !== null && CARRIED_BY_RELAY.has(value);
}

/** Whether a failure, or any error it was caused by, came through a relay. */
export function chainCarriedByRelay(error: unknown): boolean {
  const seen: Array<unknown> = [];
  let current: unknown = error;
  while (typeof current === "object" && current !== null && seen.length < 8) {
    if (seen.includes(current)) return false;
    if (CARRIED_BY_RELAY.has(current)) return true;
    seen.push(current);
    current = (current as { readonly cause?: unknown }).cause;
  }
  return false;
}

const DIALLED_ORIGIN = new WeakMap<object, string>();

/** Marks the origin a response came from, so the hello can be checked against the route dialled. */
export function markDialledOrigin<T extends object>(value: T, origin: string): T {
  DIALLED_ORIGIN.set(value, origin);
  return value;
}

/** The origin a response came from, when a route choice dialled one. */
export function dialledOriginOf(value: unknown): string | undefined {
  return typeof value === "object" && value !== null ? DIALLED_ORIGIN.get(value) : undefined;
}

const ROUTE_FAILURES = new WeakMap<object, ReadonlyArray<HostRouteFailure>>();

/** Marks a failure that ended an attempt over several routes with how each route failed. */
export function markHostRouteFailures<T extends object>(
  value: T,
  routes: ReadonlyArray<HostRouteFailure>,
): T {
  ROUTE_FAILURES.set(value, routes);
  return value;
}

/** How each route failed, when an attempt tried more than one. */
export function hostRouteFailuresOf(error: unknown): ReadonlyArray<HostRouteFailure> | undefined {
  const seen: Array<unknown> = [];
  let current: unknown = error;
  while (typeof current === "object" && current !== null && seen.length < 8) {
    if (seen.includes(current)) return undefined;
    const routes = ROUTE_FAILURES.get(current);
    if (routes !== undefined) return routes;
    seen.push(current);
    current = (current as { readonly cause?: unknown }).cause;
  }
  return undefined;
}
