// One thread's live visitor links for the host's own person away from the
// desktop's Settings: a window on this host, or a device they paired directly
// at Full (maintainer request, 2026-12-26). The same service signs, checks and
// stops the links, so nothing here widens what a visitor sees. The host's whole
// link list, the hub's switch and the public entrance stay on the desktop
// routes. Canonical: docs/design/hub-and-spokes.md "Visitor links".

import {
  EventActorDeviceId,
  VisitorLinkId,
  decodeHubVisitorShareRequest,
  type AuditActingPrincipal,
} from "@octant/contracts";
import {
  THREAD_VISITOR_LINK_SHARE_PATH,
  THREAD_VISITOR_LINK_STOP_PATH,
  THREAD_VISITOR_LINKS_PATH,
  decodeThreadVisitorLinksTarget,
  decodeThreadVisitorShareCommand,
  decodeThreadVisitorStopCommand,
  type ThreadVisitorLinks,
  type ThreadVisitorLinksTarget,
  type ThreadVisitorStopResult,
} from "@octant/contracts/thread-visitor-links";
import { Schema } from "effect";
import { principalIsDirectlyPaired, type ClientPrincipal } from "../clientPrincipal";
import {
  authenticateRoutePrincipal,
  boundPrincipalIsThePerson,
  retainRouteAdmissionCurrent,
} from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { SpokeVisitorService } from "./spokeVisitorService";

const MAX_BODY_BYTES = 1_024;
const decodeLinkId = Schema.decodeUnknownSync(VisitorLinkId);
const decodeDeviceId = Schema.decodeUnknownSync(EventActorDeviceId);

export interface ThreadVisitorLinkRouteOptions {
  readonly visitors: Pick<SpokeVisitorService, "view" | "share" | "stop" | "setup">;
  /** Whether a device is still one the host's own person paired directly at Full. */
  readonly personDevice: (deviceId: string) => boolean;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

export function createThreadVisitorLinkRouteHandler(options: ThreadVisitorLinkRouteOptions) {
  const now = options.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const read = url.pathname === THREAD_VISITOR_LINKS_PATH;
    const share = url.pathname === THREAD_VISITOR_LINK_SHARE_PATH;
    if (!read && !share && url.pathname !== THREAD_VISITOR_LINK_STOP_PATH) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname) || (origin !== null && !isAllowedRendererOrigin(origin)))
      return respond({ error: "Visitor link origin is not allowed." }, 400, null);
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: headers(origin) });
    if (request.method !== (read ? "GET" : "POST"))
      return respond({ error: "Visitor link method is not supported." }, 405, origin);

    let principal: ClientPrincipal;
    let current: () => boolean;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: options.windowAuthorityStore,
        now: now(),
      });
      principal = context.principal;
      current = retainRouteAdmissionCurrent({
        request,
        context,
        store: options.windowAuthorityStore,
        now,
      });
    } catch (error) {
      return respond(
        { error: "Visitor link request is unauthorized." },
        error instanceof WindowAuthorityError && error.category !== "invalid" ? 401 : 400,
        origin,
      );
    }
    const allowed = () =>
      current() &&
      boundPrincipalIsThePerson(request) &&
      (principal.kind === "local-window" ||
        (principalIsDirectlyPaired(principal) && options.personDevice(String(principal.deviceId))));
    const refused = () =>
      respond(
        { error: "Share a thread from its computer or a device paired with Full access." },
        403,
        origin,
      );
    if (!allowed()) return refused();

    if (read) {
      let thread: ThreadVisitorLinksTarget;
      try {
        if (url.searchParams.size !== 2) throw new Error("target");
        thread = decodeThreadVisitorLinksTarget({
          mode: url.searchParams.get("mode"),
          threadId: url.searchParams.get("threadId"),
        });
      } catch {
        return respond({ error: "Visitor link thread is invalid." }, 400, origin);
      }
      return respond(linksOf(options.visitors, thread), 200, origin);
    }

    let body: unknown;
    try {
      const text = await request.text();
      if (url.search !== "" || Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES)
        throw new Error("size");
      body = JSON.parse(text);
    } catch {
      return respond({ error: "Visitor link command is invalid." }, 400, origin);
    }
    // Reading the body waits on the caller; a device revoked meanwhile shares nothing.
    if (!allowed()) return refused();
    const acting: AuditActingPrincipal =
      principal.kind === "local-window"
        ? { kind: "local-window" }
        : { kind: "remote-device", deviceId: decodeDeviceId(String(principal.deviceId)) };
    if (share) {
      let input;
      try {
        input = decodeHubVisitorShareRequest({
          ...decodeThreadVisitorShareCommand(body),
          scope: "read",
        });
      } catch {
        return respond({ error: "Visitor link command is invalid." }, 400, origin);
      }
      return respond(await options.visitors.share(input, acting), 200, origin);
    }
    let stop;
    try {
      stop = decodeThreadVisitorStopCommand(body);
    } catch {
      return respond({ error: "Visitor link command is invalid." }, 400, origin);
    }
    const ofThread = linksOf(options.visitors, stop).links.some(
      (link) => link.linkId === stop.linkId,
    );
    const outcome: ThreadVisitorStopResult = ofThread
      ? await options.visitors.stop(String(stop.linkId), acting)
      : { status: "refused", kind: "unknown-link" };
    return respond(outcome, 200, origin);
  };
}

/** Only this thread's links; another thread's never leave the host here. */
function linksOf(
  visitors: ThreadVisitorLinkRouteOptions["visitors"],
  thread: ThreadVisitorLinksTarget,
): ThreadVisitorLinks {
  const view = visitors.view();
  return {
    setup: visitors.setup(),
    published: view.published,
    links: view.links
      .filter((link) => link.mode === thread.mode && link.threadId === thread.threadId)
      .map((link) => ({
        linkId: decodeLinkId(link.linkId),
        scope: link.scope,
        expiresAt: link.expiresAt,
        opened: link.opened,
      })),
  };
}

function headers(origin: string | null): Record<string, string> {
  return {
    "content-type": "application/json",
    "cache-control": "no-store",
    ...loopbackCorsHeaders(
      origin,
      "GET, POST, OPTIONS",
      "content-type, x-octant-window-capability",
    ),
  };
}

function respond(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}
