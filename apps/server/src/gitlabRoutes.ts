import type { GitlabConnectionSnapshot } from "@octant/contracts/gitlab-connection";
import { isAgentGrantSession, principalActsAsHostPerson } from "./clientPrincipal";
import { resolvePrincipalRouteContext } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "./shellRoutes";
import type { WindowAuthorityStore } from "./windowAuthorityStore";

export const GITLAB_CONNECTION_ROUTE = "/api/gitlab/connection";
export const GITLAB_CONNECTION_CHECK_ROUTE = "/api/gitlab/connection/check";

export interface GitlabConnectionRoutePort {
  /** Settings › GitLab, from the caches where they are fresh. */
  snapshot(signal: AbortSignal): Promise<GitlabConnectionSnapshot>;
  /** Check again: clears every GitLab cache, then reads afresh. */
  checkAgain(signal: AbortSignal): Promise<GitlabConnectionSnapshot>;
}

/**
 * Settings › GitLab. It reads states only: the login belongs to `glab`, so
 * there is no sign-in or sign-out here, only the command the person runs. The
 * routes answer the host's own person, and nothing while the GitLab plugin is
 * switched off, so no `glab` runs for a switched-off plugin.
 */
export function createGitlabRouteHandler(dependencies: {
  readonly service: GitlabConnectionRoutePort;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly isEffective: () => boolean;
  readonly now?: () => number;
}) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const read = url.pathname === GITLAB_CONNECTION_ROUTE;
    if (!read && url.pathname !== GITLAB_CONNECTION_CHECK_ROUTE) return undefined;
    if (!dependencies.isEffective()) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return failure("invalid", 400, origin);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(origin) });
    }
    if (
      (read && request.method !== "GET" && request.method !== "HEAD") ||
      (!read && request.method !== "POST") ||
      url.search !== ""
    ) {
      return failure("invalid", 400, origin);
    }
    let context;
    try {
      context = resolvePrincipalRouteContext({
        request,
        body: undefined,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch {
      return failure("unauthorized", 401, origin);
    }
    if (
      (context.principal.kind !== "local-window" && context.principal.kind !== "remote-device") ||
      !principalActsAsHostPerson(context.principal) ||
      isAgentGrantSession(context.principal)
    ) {
      return failure("unauthorized", 403, origin);
    }
    try {
      const snapshot = read
        ? await dependencies.service.snapshot(request.signal)
        : await dependencies.service.checkAgain(request.signal);
      return Response.json(snapshot, { status: 200, headers: cors(origin) });
    } catch {
      return failure("unavailable", 503, origin);
    }
  };
}

function failure(
  category: "invalid" | "unauthorized" | "unavailable",
  status: number,
  origin: string | null,
) {
  return Response.json(
    {
      category,
      message:
        category === "unauthorized"
          ? "GitLab request is unauthorized."
          : category === "unavailable"
            ? "GitLab is unavailable."
            : "GitLab request is invalid.",
    },
    { status, headers: cors(origin) },
  );
}

function cors(origin: string | null) {
  return {
    "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-octant-window-capability",
    vary: "Origin",
    ...(origin === null ? {} : { "access-control-allow-origin": origin }),
  };
}
