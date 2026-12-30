import {
  decodeThreadReadPositionRequest,
  decodeThreadReadPositionResult,
  THREAD_READ_POSITIONS_PATH,
  type ThreadReadPositionResult,
} from "@octant/contracts/thread-read-positions";
import { eventActorForPrincipal } from "../principalEventActor";
import { isAllowedOrigin } from "../diagnosticsExportRoutes";
import {
  authenticateRouteWindowId,
  boundPrincipalSharesReadState,
  readPrincipalRouteContext,
} from "../principalRouteContext";
import { isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { ThreadReadPositionService } from "./threadReadPositionService";

const HEADERS = "content-type, x-octant-window-capability";
/** 200 positions of about 110 bytes each fit with room to spare. */
const BODY_LIMIT = 32 * 1_024;

export interface ThreadReadPositionRouteDependencies {
  readonly service: Pick<ThreadReadPositionService, "recordReadThrough" | "markUnread">;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * `POST /api/threads/read-positions`: how far the host's own person has read
 * their threads, or a Mark unread. The route itself refuses every caller that
 * is not the host's person or a device they paired, whatever its access level:
 * the remote catalogue lets a Read only device through because the move
 * changes no thread, and this check is what keeps an unproved device's reads out of
 * the person's state.
 */
export function createThreadReadPositionRouteHandler(
  dependencies: ThreadReadPositionRouteDependencies,
) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== THREAD_READ_POSITIONS_PATH) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failure("Read position requests must use loopback.", 400, null);
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failure("Renderer origin is not allowed.", 400, origin);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "POST") return failure("Read positions require POST.", 405, origin);

    try {
      if (readPrincipalRouteContext(request) === undefined) {
        authenticateRouteWindowId({
          request,
          store: dependencies.windowAuthorityStore,
          now: now(),
        });
      }
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failure("Read positions are unauthorized.", 401, origin);
      }
      return failure("Read position request is invalid.", 400, origin);
    }
    if (!boundPrincipalSharesReadState(request)) {
      return json(
        {
          kind: "refused",
          reason: "not-shared",
          message: "This device does not share the host person's read state.",
        },
        403,
        origin,
      );
    }

    const body = await readBody(request);
    if (body.kind !== "ok") return failure("Request body must be valid JSON.", 400, origin);
    let decoded;
    try {
      decoded = decodeThreadReadPositionRequest(body.value);
    } catch {
      return failure("Read position request is invalid.", 400, origin);
    }
    const actor = eventActorForPrincipal(readPrincipalRouteContext(request)?.principal);
    const outcome =
      decoded.kind === "read-through"
        ? dependencies.service.recordReadThrough(actor, decoded.positions)
        : dependencies.service.markUnread(actor, decoded.mode, decoded.threadId);
    if (outcome.status === "unavailable") {
      return json(
        { kind: "refused", reason: "unavailable", message: outcome.message },
        503,
        origin,
      );
    }
    return json({ kind: "recorded", accepted: outcome.accepted }, 200, origin);
  };
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "access-control-allow-origin": origin ?? "",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": HEADERS,
  };
}

function json(body: ThreadReadPositionResult, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(decodeThreadReadPositionResult(body)), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function failure(message: string, status: number, origin: string | null): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

async function readBody(
  request: Request,
): Promise<{ readonly kind: "ok"; readonly value: unknown } | { readonly kind: "invalid" }> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > BODY_LIMIT) return { kind: "invalid" };
  try {
    const text = await request.text();
    if (text.length > BODY_LIMIT) return { kind: "invalid" };
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid" };
  }
}
