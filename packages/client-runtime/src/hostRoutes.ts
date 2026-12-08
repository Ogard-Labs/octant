// A host serves every private LAN and Tailscale address it has, all on one key
// and pin. A device keeps the host's routes beside its primary origin and
// reaches the host on whichever one answers: the route that last worked, then
// the saved order, then the hub's relay if the person turned it on. It moves on
// only when nothing of the request was sent, so a request that may have
// reached the host is never sent again on another route. A pin mismatch moves
// to the next direct route but never to the relay.

import { REMOTE_ROUTES_PATH, decodeRemoteRoutesAnswer } from "@octant/contracts";
import { classifyRemoteListenerAddress } from "@octant/domain";
import { ListenerTrustRefused, ListenerUnreachable } from "./remoteListenerTrust";
import {
  addressClassOfOrigin,
  carriedByRelay,
  hostConnectionFailureOf,
  markHostRouteFailures,
  type HostRouteFailure,
} from "./hostConnectionDiagnosis";
import { createRelayFallbackFetch, type RelayAwayMemory } from "./pairedHostRelay";
import type { HostFederationTransports } from "./hostFederationTransports";

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Which route answered last, kept in memory for one host. */
export interface HostRouteMemory {
  lastWorked: string | undefined;
}

export function createHostRouteMemory(): HostRouteMemory {
  return { lastWorked: undefined };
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

/** Whether an origin is an exact HTTPS origin on a private LAN or Tailscale address. */
export function isPrivateListenerOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.origin !== origin) return false;
  const reach = classifyRemoteListenerAddress(url.hostname.replace(/^\[(.*)\]$/, "$1"));
  return reach === "lan-private" || reach === "tailscale";
}

/** A host's routes, primary first; a record saved before routes existed has its one origin. */
export function hostRoutesOf(record: {
  readonly origin: string;
  readonly routes?: ReadonlyArray<string> | undefined;
}): ReadonlyArray<string> {
  const others = (record.routes ?? []).filter((route) => route !== record.origin);
  return [record.origin, ...new Set(others)];
}

/**
 * The routes a host's answer names, to keep in place of the saved ones, or
 * "unchanged" when the answer is not a list of origins. An address outside the
 * private network is dropped here and refused again by the transport.
 */
export async function hostRoutesFromResponse(
  response: Response,
): Promise<ReadonlyArray<string> | "unchanged"> {
  if (response.status !== 200) return "unchanged";
  try {
    const answer = decodeRemoteRoutesAnswer(await response.json());
    const routes = answer.origins.filter(isPrivateListenerOrigin);
    return routes.length > 0 ? routes : "unchanged";
  } catch {
    return "unchanged";
  }
}

export { REMOTE_ROUTES_PATH };

/**
 * Asks every connected paired host which addresses it serves now. Where the
 * answer is kept depends on the app: the desktop's main process keeps it from
 * the answer it carries, so `remember` may do nothing there.
 */
export async function learnHostRoutes(input: {
  readonly transports: Pick<HostFederationTransports, "list" | "remoteTransportFor">;
  readonly remember: (origin: string, routes: ReadonlyArray<string>) => void | Promise<void>;
}): Promise<void> {
  await Promise.allSettled(
    input.transports.list().map(async (slot) => {
      const origin = slot.origin;
      const transport = input.transports.remoteTransportFor(slot.hostId);
      if (origin === undefined || transport === undefined) return;
      const learned = await hostRoutesFromResponse(
        await transport.authenticatedFetch({
          method: "GET",
          // Written out for the wiring check, which finds a route's callers by
          // their literal paths; the type keeps it equal to the contract's.
          path: "/api/remote/routes" satisfies typeof REMOTE_ROUTES_PATH,
        }),
      );
      if (learned !== "unchanged") await input.remember(origin, learned);
    }),
  );
}

/** Whether a failure proves nothing of the request left: the only case that moves to another route. */
function nothingSent(error: unknown): boolean {
  if (error instanceof ListenerUnreachable) return true;
  return (
    error instanceof ListenerTrustRefused &&
    (error.reason === "pin-mismatch" || error.reason === "not-private-address")
  );
}

function urlOf(request: RequestInfo | URL): string {
  return typeof request === "string"
    ? request
    : request instanceof URL
      ? request.href
      : request.url;
}

/** The same request sent to another of the host's origins, with its Origin header moved along. */
function retarget(
  request: RequestInfo | URL,
  init: RequestInit | undefined,
  from: string,
  to: string,
): readonly [RequestInfo | URL, RequestInit | undefined] {
  const url = urlOf(request);
  const moved = `${to}${url.slice(from.length)}`;
  const original = typeof request === "object" && "clone" in request ? request.clone() : undefined;
  const headers = new Headers(init?.headers ?? original?.headers);
  if (headers.get("origin") === from) headers.set("origin", to);
  if (original !== undefined) return [new Request(moved, original), { ...init, headers }];
  return [moved, { ...init, headers }];
}

/**
 * A `fetch` to one host over its routes. A request to the primary origin tries
 * the route that last worked, then the saved order, then the relay when
 * `relayed` gives one and every direct route was unreachable. A request to
 * another of the host's origins (a session lives on the route it was made on)
 * goes to that route alone. Each answer is marked with the origin it came from.
 */
export function createRouteFallbackFetch(input: {
  readonly primary: string;
  /** Saved order, primary first; absent or empty means the primary alone. */
  readonly routes?: ReadonlyArray<string>;
  readonly directFor: (origin: string) => Fetch;
  readonly relayed?: () => Fetch | undefined;
  readonly memory?: HostRouteMemory;
  readonly away?: RelayAwayMemory;
  readonly now?: () => number;
}): Fetch {
  const memory = input.memory ?? createHostRouteMemory();
  const saved = hostRoutesOf({ origin: input.primary, routes: input.routes });

  const overRoutes = async (
    request: RequestInfo | URL,
    init: RequestInit | undefined,
    tried: Array<HostRouteFailure>,
  ): Promise<Response> => {
    const last = memory.lastWorked;
    const order =
      last !== undefined && saved.includes(last)
        ? [last, ...saved.filter((route) => route !== last)]
        : saved;
    const errors: Array<unknown> = [];
    for (const origin of order) {
      const [target, targetInit] =
        origin === input.primary ? [request, init] : retarget(request, init, input.primary, origin);
      try {
        const response = await input.directFor(origin)(target, targetInit);
        memory.lastWorked = origin;
        return markDialledOrigin(response, origin);
      } catch (error) {
        if (init?.signal?.aborted === true || !nothingSent(error)) throw error;
        errors.push(error);
        tried.push(routeFailure("direct", origin, error));
      }
    }
    // A pin mismatch anywhere ends the attempt here: the relay wrapper moves
    // on only after `ListenerUnreachable`, so a mismatch never reaches the hub.
    const mismatch = errors.find(
      (error) => error instanceof ListenerTrustRefused && error.reason === "pin-mismatch",
    );
    throw mismatch ?? errors.at(-1) ?? new ListenerUnreachable();
  };

  return async (request, init) => {
    const url = urlOf(request);
    const onPrimary = url === input.primary || url.startsWith(`${input.primary}/`);
    if (!onPrimary) {
      const origin = new URL(url).origin;
      return markDialledOrigin(await input.directFor(origin)(request, init), origin);
    }
    const tried: Array<HostRouteFailure> = [];
    const direct: Fetch = (each, eachInit) => overRoutes(each, eachInit, tried);
    const relayed = input.relayed;
    const via =
      relayed === undefined
        ? direct
        : createRelayFallbackFetch({
            direct,
            relayed,
            ...(input.away === undefined ? {} : { away: input.away }),
            ...(input.now === undefined ? {} : { now: input.now }),
          });
    try {
      const response = await via(request, init);
      return dialledOriginOf(response) === undefined
        ? markDialledOrigin(response, input.primary)
        : response;
    } catch (error) {
      // When more than one route was tried, the failure carries each one's
      // stage, so a report shows every route and not only the last.
      const all = carriedByRelay(error)
        ? [...tried, routeFailure("relay", input.primary, error)]
        : tried;
      if (all.length > 1 && typeof error === "object" && error !== null) {
        markHostRouteFailures(error, all);
      }
      throw error;
    }
  };
}

function routeFailure(
  route: HostRouteFailure["route"],
  origin: string,
  error: unknown,
): HostRouteFailure {
  const failure = hostConnectionFailureOf(error);
  return {
    route,
    addressClass: addressClassOfOrigin(origin),
    ...(failure === undefined ? {} : { failure }),
  };
}
