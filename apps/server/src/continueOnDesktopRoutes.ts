import { randomUUID } from "node:crypto";
import type { WindowId } from "@octant/contracts";
import {
  CONTINUE_ON_DESKTOP_PATH,
  DESKTOP_CONTINUATION_WINDOW_PATH,
  decodeDesktopContinuationCommand,
  decodeDesktopContinuationTarget,
  type DesktopContinuation,
  type DesktopContinuationTarget,
} from "@octant/contracts/continue-on-desktop";
import { principalActsAsHostPerson, principalIsDirectlyPaired } from "./clientPrincipal";
import { authenticateRoutePrincipal, retainRouteAdmissionCurrent } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "./shellRoutes";
import type { WindowAuthorityStore } from "./windowAuthorityStore";

interface Pending {
  readonly target: DesktopContinuationTarget;
  readonly current: () => boolean;
  readonly finish: (offered: boolean) => void;
}

/** A location waits for one local window. A later phone request replaces the previous offer. */
export function createContinueOnDesktopRoutes(options: {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly changed: () => void;
  readonly resolve: (
    scope: WindowId,
    target: DesktopContinuationTarget,
  ) => Promise<Omit<DesktopContinuation, "target"> | undefined>;
}) {
  let pending: Pending | undefined;
  let offered:
    | {
        readonly requestId: string;
        readonly windowId: WindowId;
        readonly target: DesktopContinuationTarget;
        readonly expires: number;
      }
    | undefined;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const window = url.pathname === DESKTOP_CONTINUATION_WINDOW_PATH;
    if (!window && url.pathname !== CONTINUE_ON_DESKTOP_PATH) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname) || (origin !== null && !isAllowedRendererOrigin(origin)))
      return new Response(null, { status: 400 });
    const headers = loopbackCorsHeaders(
      origin,
      "POST, OPTIONS",
      "content-type, x-octant-window-capability",
    );
    const empty = (status: number) => new Response(null, { status, headers });
    if (request.method === "OPTIONS") return empty(204);
    if (request.method !== "POST") return empty(405);
    if (url.search) return empty(400);
    const store = options.windowAuthorityStore;
    let context;
    try {
      context = authenticateRoutePrincipal({ request, store, now: Date.now() });
    } catch {
      return empty(401);
    }
    const { principal, scopeId } = context;
    if (
      window
        ? principal.kind !== "local-window"
        : !principalIsDirectlyPaired(principal) || !principalActsAsHostPerson(principal)
    )
      return empty(403);
    const current = retainRouteAdmissionCurrent({ request, context, store, now: Date.now });
    let body: unknown;
    try {
      const text = await request.text();
      if (Buffer.byteLength(text) > 16_384) return empty(413);
      body = JSON.parse(text);
    } catch {
      return empty(400);
    }
    if (!current()) return empty(403);
    const resolve = async (target: DesktopContinuationTarget) => {
      try {
        return await options.resolve(scopeId, target);
      } catch {
        return undefined;
      }
    };
    if (!window) {
      let target;
      try {
        target = decodeDesktopContinuationTarget(body);
      } catch {
        return empty(400);
      }
      if (!(await resolve(target))) return empty(404);
      if (!current()) return empty(403);
      if (pending) return empty(409);
      const received = await new Promise<boolean>((resolveReceipt) => {
        const timer = setTimeout(() => finish(false), 5000);
        const finish = (ok: boolean) => {
          clearTimeout(timer);
          pending = undefined;
          resolveReceipt(ok);
        };
        pending = { target, current, finish };
        options.changed();
      });
      return received ? Response.json({ status: "offered" }, { headers }) : empty(503);
    }

    let command;
    try {
      command = decodeDesktopContinuationCommand(body);
    } catch {
      return empty(400);
    }
    if (command.kind === "take") {
      const waiting = pending;
      if (!waiting || !waiting.current()) return empty(204);
      const { target } = waiting;
      const thread = await resolve(target);
      // Another window may have won, or the phone may have left during the read.
      if (!thread || pending !== waiting || !waiting.current() || !current()) return empty(204);
      const requestId = randomUUID();
      offered = { windowId: scopeId, requestId, target, expires: Date.now() + 60_000 };
      waiting.finish(true);
      return Response.json(
        {
          requestId,
          title: thread.title,
          destination: target.diff ? "diff" : target.turnId ? "turn" : "thread",
        },
        { headers },
      );
    }
    if (
      !offered ||
      offered.requestId !== command.requestId ||
      offered.windowId !== scopeId ||
      offered.expires <= Date.now()
    )
      return empty(404);
    const { target } = offered;
    offered = undefined;
    const thread = await resolve(target);
    if (!thread || !current()) return empty(404);
    return Response.json({ target, ...thread }, { headers });
  };
}
