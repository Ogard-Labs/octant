import {
  decodeChangeReviewFlows,
  decodeReviewFlowsResult,
  type ChangeReviewFlows,
} from "@octant/contracts/review-flows";
import { isAgentGrantSession, principalActsAsHostPerson } from "../clientPrincipal";
import { eventActorForPrincipal } from "../principalEventActor";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import { refusedReviewFlows, type ReviewFlowsStore } from "./reviewFlowsStore";

const METHODS = "GET, PUT, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
export const REVIEW_FLOWS_PATH = "/api/review-flows";
/**
 * The bounds have no ceiling, so a document has no largest size of its own.
 * This is the model roles' limit: far more than flows written by hand come
 * to, and it keeps one request from journaling megabytes.
 */
export const REVIEW_FLOWS_MAX_BODY_BYTES = 512 * 1_024;

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

export interface ReviewFlowsRouteDependencies {
  readonly store: Pick<ReviewFlowsStore, "view" | "change">;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * Review flows (Settings › Orchestration). Only the host's own person changes
 * them, from a window on this host or a device that person paired. Any other
 * authenticated client reads them read-only, except an agent grant's session:
 * an agent sees the flows only as the block a turn receives.
 */
export function createReviewFlowsRouteHandler(dependencies: ReviewFlowsRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== REVIEW_FLOWS_PATH) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return json({ error: "Review flows requests must use loopback." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    let principal;
    try {
      principal = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      }).principal;
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return json({ error: error.message }, error.category === "invalid" ? 400 : 401, origin);
      }
      throw error;
    }
    if (isAgentGrantSession(principal)) {
      return json(refusedReviewFlows("not-the-person"), 403, origin);
    }
    const actsAsPerson = principalActsAsHostPerson(principal);
    if (request.method === "GET") {
      return json(dependencies.store.view(actsAsPerson), 200, origin);
    }
    if (request.method === "PUT") {
      if (!actsAsPerson) return json(refusedReviewFlows("not-the-person"), 403, origin);
      let command: ChangeReviewFlows;
      try {
        const text = await request.text();
        if (Buffer.byteLength(text, "utf8") > REVIEW_FLOWS_MAX_BODY_BYTES) {
          return json({ error: "Request is too large." }, 413, origin);
        }
        command = decodeChangeReviewFlows(JSON.parse(text) as unknown);
      } catch {
        return json(refusedReviewFlows("malformed"), 400, origin);
      }
      const result = decodeReviewFlowsResult(
        dependencies.store.change(command, {
          actor: eventActorForPrincipal(principal),
          actsAsHostPerson: actsAsPerson,
        }),
      );
      const status =
        result.kind !== "review-flows-refused"
          ? 200
          : result.reason === "not-the-person"
            ? 403
            : result.reason === "malformed"
              ? 400
              : 409;
      return json(result, status, origin);
    }
    return json({ error: "Method not allowed." }, 405, origin);
  };
}
