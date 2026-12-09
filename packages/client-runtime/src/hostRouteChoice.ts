// A host serves every private LAN and Tailscale address it has, all on one key
// and pin. A device keeps the host's routes beside its primary origin and
// reaches the host on whichever one answers: the route that last worked, then
// the saved order, then the hub's relay if the person turned it on. It moves on
// only when nothing of the request was sent, so a request that may have
// reached the host is never sent again on another route. A pin mismatch moves
// to the next direct route but never to the relay.

import {
  addressClassOfOrigin,
  carriedByRelay,
  dialledOriginOf,
  hostConnectionFailureOf,
  markDialledOrigin,
  markHostRouteFailures,
  type HostRouteFailure,
} from "./hostConnectionDiagnosis";
import { hostRoutesOf } from "./hostRoutes";
import { createRelayFallbackFetch, type RelayAwayMemory } from "./pairedHostRelay";
import { ListenerTrustRefused, ListenerUnreachable } from "./remoteListenerTrust";

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Which route answered last, kept in memory for one host. */
export interface HostRouteMemory {
  lastWorked: string | undefined;
}

export function createHostRouteMemory(): HostRouteMemory {
  return { lastWorked: undefined };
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
 * A `fetch` to one host over its routes. The hello on the primary origin tries
 * the route that last worked, then the saved order, then the relay when
 * `relayed` gives one and every direct route was unreachable; the connection
 * then signs in on the route that answered. Any other request goes where its
 * URL points: a session answers only on the origin it was made on, so moving a
 * primary-origin request to another route would only be refused. Such a
 * request still falls back to the relay, which carries the primary origin.
 * Each answer is marked with the origin it came from.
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
    const hello = new URL(url).pathname === "/api/remote/hello";
    const direct: Fetch = hello
      ? (each, eachInit) => overRoutes(each, eachInit, tried)
      : async (each, eachInit) =>
          markDialledOrigin(await input.directFor(input.primary)(each, eachInit), input.primary);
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
