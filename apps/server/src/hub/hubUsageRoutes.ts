import { isAgentGrantSession, principalActsAsHostPerson } from "../clientPrincipal";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { LinkedComputersUsageOutcome } from "./linkedComputerUsage";

export const HUB_MEMBERS_USAGE_PATH = "/api/usage/hub-members";

export interface HubUsageRouteDependencies {
  readonly readMembersUsage: () => Promise<LinkedComputersUsageOutcome>;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * `GET /api/usage/hub-members`: reads provider plan limits from the computers
 * linked to this one. The path is the one released phone apps ask for. Admits
 * only a local window or a Full host-person paired device; restricted,
 * read-only and agent-grant sessions are refused here and at the remote action
 * catalogue.
 */
export function createHubUsageRouteHandler(dependencies: HubUsageRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== HUB_MEMBERS_USAGE_PATH) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return refuse(400, "Hub usage reads must use loopback.", null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "GET" || url.search !== "") {
      return refuse(405, "Hub usage takes a plain GET.", origin);
    }
    try {
      const { principal } = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
      if (isAgentGrantSession(principal) || !principalActsAsHostPerson(principal)) {
        return refuse(
          403,
          "Combined usage is available only to the host's person on a Full device.",
          origin,
        );
      }
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return refuse(401, "Hub usage read is unauthorized.", origin);
      }
      throw error;
    }
    const outcome = await dependencies.readMembersUsage();
    if (outcome.status === "refused") {
      return Response.json(outcome, { status: 409, headers: corsHeaders(origin) });
    }
    return Response.json(
      { members: outcome.members },
      { status: 200, headers: corsHeaders(origin) },
    );
  };
}

function refuse(status: number, message: string, origin: string | null): Response {
  return Response.json({ message }, { status, headers: corsHeaders(origin) });
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "content-type, x-octant-window-capability",
    "cache-control": "no-store",
    vary: "Origin",
  });
  if (origin !== null && isAllowedRendererOrigin(origin)) {
    headers.set("access-control-allow-origin", origin);
  }
  return headers;
}
