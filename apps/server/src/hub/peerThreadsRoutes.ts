// Member-to-member routes for cross-computer thread status, transcript, and
// state reads on the private listener. Signed with the sender's identity key
// and pinned like delegation; never carries a paired device's session.

import { MAX_PEER_THREAD_ACT_BODY_BYTES } from "@octant/contracts";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER } from "./hubLink";
import { readBody, refused } from "./hubLinkRoutes";
import type { PeerThreadsRefusal, PeerThreadsService } from "./peerThreadsService";

export const PEER_THREADS_ROUTES = {
  list: "/api/computers/threads",
  read: "/api/computers/threads/read",
  state: "/api/computers/threads/state",
  /** One thread action from another member's agent: start, send, steer, stop, and the rest. */
  act: "/api/computers/threads/act",
  /** What the asking member's agents may do here: its own grant's items, never another's. */
  grant: "/api/computers/threads/grant",
  /** Provider profiles, models, per-model options, and unavailable reasons under the asking member's grant. */
  capabilities: "/api/computers/threads/capabilities",
} as const;

type RouteValue = (typeof PEER_THREADS_ROUTES)[keyof typeof PEER_THREADS_ROUTES];

const NO_STORE = { "cache-control": "no-store" } as const;

function refusalStatus(kind: PeerThreadsRefusal["kind"]): number {
  switch (kind) {
    case "unauthenticated":
      return 401;
    case "invalid":
      return 400;
    case "rate-limited":
      return 429;
    case "unavailable":
      return 503;
    case "unauthorized":
      return 403;
  }
}

function refusedWith(receipt: PeerThreadsRefusal): Response {
  return Response.json(
    { status: "refused", kind: receipt.kind },
    { status: refusalStatus(receipt.kind), headers: NO_STORE },
  );
}

export interface PeerThreadsRouteOptions {
  readonly peerThreads: PeerThreadsService;
}

export function createPeerThreadsRouteHandler(
  options: PeerThreadsRouteOptions,
): (request: Request) => Promise<Response | undefined> {
  return async (request) => {
    const url = new URL(request.url);
    const route = (Object.values(PEER_THREADS_ROUTES) as ReadonlyArray<string>).includes(
      url.pathname,
    )
      ? (url.pathname as RouteValue)
      : undefined;
    if (route === undefined) return undefined;
    if (request.method !== "POST" || url.search !== "") return refused(405, "invalid");
    // An act carries a whole message, up to 120,000 characters in any script.
    const body = await readBody(
      request,
      ...(route === PEER_THREADS_ROUTES.act ? [MAX_PEER_THREAD_ACT_BODY_BYTES] : []),
    );
    if (body === undefined) return refused(413, "invalid");
    const signed = {
      header: request.headers.get(HUB_LINK_HEADER),
      publicKey: request.headers.get(HUB_PEER_KEY_HEADER),
      method: request.method,
      path: route,
      body,
    };
    if (route === PEER_THREADS_ROUTES.list) {
      const outcome = await options.peerThreads.list(signed);
      return outcome.status === "listed"
        ? Response.json(outcome.response, { headers: NO_STORE })
        : refusedWith(outcome);
    }
    if (route === PEER_THREADS_ROUTES.read) {
      const outcome = await options.peerThreads.read(signed);
      return outcome.status === "read"
        ? Response.json(outcome.response, { headers: NO_STORE })
        : refusedWith(outcome);
    }
    if (route === PEER_THREADS_ROUTES.act) {
      const outcome = await options.peerThreads.act(signed);
      return outcome.status === "acted"
        ? Response.json(outcome.response, { headers: NO_STORE })
        : refusedWith(outcome);
    }
    if (route === PEER_THREADS_ROUTES.grant) {
      const outcome = options.peerThreads.grant(signed);
      return outcome.status === "granted"
        ? Response.json(outcome.response, { headers: NO_STORE })
        : refusedWith(outcome);
    }
    if (route === PEER_THREADS_ROUTES.capabilities) {
      const outcome = options.peerThreads.capabilities(signed);
      return outcome.status === "capabilities"
        ? Response.json(outcome.response, { headers: NO_STORE })
        : refusedWith(outcome);
    }
    const outcome = options.peerThreads.state(signed);
    return outcome.status === "state"
      ? Response.json(outcome.response, { headers: NO_STORE })
      : refusedWith(outcome);
  };
}
