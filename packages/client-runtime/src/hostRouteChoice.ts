// A host serves every private LAN and Tailscale address it has, all on one key
// and pin. A device keeps the host's routes beside its primary origin and
// reaches the host on whichever one answers, in the app's preferred order,
// then the hub's relay if the person turned it on. It moves on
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

/**
 * How long a hello waits on one route before the next route is dialled too.
 * A dead address takes a full dial timeout (10 s) to fail, so dialling them
 * one after another could spend the whole 15 s handshake before the relay.
 */
export const HOST_ROUTE_STAGGER_MS = 300;
/**
 * How long the direct routes have together when the relay can follow, so the
 * relay still has most of the handshake's 15 s. A live private address
 * answers a hello well within it.
 */
export const DIRECT_ROUTES_BUDGET_BEFORE_RELAY_MS = 3_000;

/**
 * What a look at a private address asks for. The pinned connection already
 * proves which host answers, and a hello would spend the host's small budget
 * for new connections.
 */
const LOOK_PATH = "/health";

/** Which route answered last, kept in memory for one host. */
export interface HostRouteMemory {
  lastWorked: string | undefined;
  /** Failed direct routes in the latest hello. Losing a race is not a failure. */
  offline?: ReadonlyArray<string>;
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
 * the app's order, or the route that last worked and the saved order, then the relay when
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
  /** Orders only the routes already learned from this host. */
  readonly priority?: ReadonlyArray<string>;
  readonly directFor: (origin: string) => Fetch;
  readonly relayed?: () => Fetch | undefined;
  /** Optional ordered fallback relay fetches (primary + standbys). */
  readonly relayedCandidates?: () => ReadonlyArray<Fetch>;
  readonly memory?: HostRouteMemory;
  readonly away?: RelayAwayMemory;
  readonly now?: () => number;
}): Fetch {
  const memory = input.memory ?? createHostRouteMemory();
  const saved = hostRoutesOf({ origin: input.primary, routes: input.routes });

  /**
   * Races the hello across the direct routes, the next one after a short
   * stagger or as soon as one fails, and
   * the first answer wins while the others are aborted. A hello carries no
   * authority, so dialling it on several routes at once is safe. A failure
   * that may have sent something ends the race; a pin mismatch ends it after
   * the others, and never leads to the relay.
   */
  const overRoutes = (
    request: RequestInfo | URL,
    init: RequestInit | undefined,
    tried: Array<HostRouteFailure>,
    /** Whether a relay can follow, asked only once the direct share runs out. */
    relayFollows: (() => boolean) | undefined,
  ): Promise<Response> => {
    const last = memory.lastWorked;
    const preferred = input.priority ?? (last === undefined ? [] : [last]);
    const order = [...new Set([...preferred.filter((route) => saved.includes(route)), ...saved])];
    return new Promise<Response>((resolve, reject) => {
      const attempts = new Map<string, AbortController>();
      const offline: string[] = [];
      const errors: Array<unknown> = [];
      let next = 0;
      let settled = false;
      let stagger: ReturnType<typeof setTimeout> | undefined;
      let budget: ReturnType<typeof setTimeout> | undefined;
      const settle = (winner: string | undefined, outcome: () => void) => {
        if (settled) return;
        settled = true;
        if (!init?.signal?.aborted) memory.offline = offline;
        if (stagger !== undefined) clearTimeout(stagger);
        if (budget !== undefined) clearTimeout(budget);
        for (const [origin, controller] of attempts) {
          if (origin !== winner) controller.abort();
        }
        outcome();
      };
      const failAll = () => {
        const mismatch = errors.find(
          (error) => error instanceof ListenerTrustRefused && error.reason === "pin-mismatch",
        );
        const error = mismatch ?? errors.at(-1) ?? new ListenerUnreachable("reach");
        settle(undefined, () => reject(error));
      };
      const launch = (): void => {
        if (settled) return;
        const origin = order[next];
        if (origin === undefined) return;
        next += 1;
        if (stagger !== undefined) clearTimeout(stagger);
        stagger = next < order.length ? setTimeout(launch, HOST_ROUTE_STAGGER_MS) : undefined;
        const controller = new AbortController();
        attempts.set(origin, controller);
        // The caller's own deadline aborts every route; `AbortSignal.any` is
        // missing from the phone's runtime, so it is followed by hand. A route
        // that fails or loses stops following it, so a long-lived signal does
        // not collect one listener per route; the winner keeps it, so the
        // deadline still covers reading the hello's body.
        const outer = init?.signal;
        let unfollow = (): void => undefined;
        if (outer !== undefined && outer !== null) {
          if (outer.aborted) controller.abort(outer.reason);
          else {
            const follow = () => controller.abort(outer.reason);
            outer.addEventListener("abort", follow, { once: true });
            unfollow = () => outer.removeEventListener("abort", follow);
          }
        }
        const signal = controller.signal;
        const [target, targetInit] =
          origin === input.primary
            ? [request, init]
            : retarget(request, init, input.primary, origin);
        input
          .directFor(origin)(target, { ...targetInit, signal })
          .then(
            (response) => {
              attempts.delete(origin);
              if (settled) {
                unfollow();
                void response.body?.cancel().catch(() => undefined);
                return;
              }
              memory.lastWorked = origin;
              settle(origin, () => resolve(markDialledOrigin(response, origin)));
            },
            (error: unknown) => {
              attempts.delete(origin);
              unfollow();
              if (settled) return;
              if (init?.signal?.aborted === true || !nothingSent(error)) {
                settle(undefined, () => reject(error));
                return;
              }
              errors.push(error);
              offline.push(origin);
              tried.push(routeFailure("direct", origin, error));
              if (next < order.length) launch();
              else if (attempts.size === 0) failAll();
            },
          );
      };
      if (relayFollows !== undefined) {
        budget = setTimeout(() => {
          budget = undefined;
          // With the relay off, a slow direct route keeps the whole handshake.
          if (!relayFollows()) return;
          // Routes still dialling count as unreachable, so the relay runs
          // with the rest of the handshake's time.
          for (const origin of attempts.keys()) {
            offline.push(origin);
            const late = new ListenerUnreachable("reach");
            errors.push(late);
            tried.push(routeFailure("direct", origin, late));
          }
          failAll();
        }, DIRECT_ROUTES_BUDGET_BEFORE_RELAY_MS);
      }
      launch();
    });
  };

  const lookAt = (origin: string, signal: AbortSignal): Promise<Response> =>
    input.directFor(origin)(`${origin}${LOOK_PATH}`, { method: "GET", signal });
  const lookElsewhere = async (signal: AbortSignal): Promise<boolean> => {
    const answers = await Promise.all(
      saved
        .filter((origin) => origin !== input.primary)
        .map((origin) =>
          lookAt(origin, signal).then(
            (response) => {
              void response.body?.cancel().catch(() => undefined);
              return true;
            },
            () => false,
          ),
        ),
    );
    return answers.includes(true);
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
    // `relayed` is asked at most once per request, and only when the relay
    // may be needed: when the direct share runs out, or when the fallback
    // runs. A request that a direct route answers, or that a pin mismatch
    // ends, never asks it.
    const relayedListOnce: (() => ReadonlyArray<Fetch>) | undefined =
      input.relayedCandidates === undefined && input.relayed === undefined
        ? undefined
        : (() => {
            const askMany = input.relayedCandidates;
            const askOne = input.relayed;
            let asked: { readonly relays: ReadonlyArray<Fetch> } | undefined;
            return () => {
              if (asked === undefined) {
                const listed = askMany?.();
                if (listed !== undefined && listed.length > 0) {
                  asked = { relays: listed };
                } else {
                  const single = askOne?.();
                  asked = { relays: single === undefined ? [] : [single] };
                }
              }
              return asked.relays;
            };
          })();
    const direct: Fetch = hello
      ? (each, eachInit) =>
          overRoutes(
            each,
            eachInit,
            tried,
            relayedListOnce === undefined ? undefined : () => relayedListOnce().length > 0,
          )
      : async (each, eachInit) =>
          markDialledOrigin(await input.directFor(input.primary)(each, eachInit), input.primary);
    const via =
      relayedListOnce === undefined
        ? direct
        : createRelayFallbackFetch({
            direct,
            lookHome: (signal) => lookAt(input.primary, signal),
            ...(saved.length < 2 ? {} : { lookElsewhere }),
            relayed: () => relayedListOnce()[0],
            relayedCandidates: relayedListOnce,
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
