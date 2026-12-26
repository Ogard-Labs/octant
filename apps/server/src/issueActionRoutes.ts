import {
  decodeIssueActionCommand,
  decodeIssueActionContextQuery,
  ISSUE_ACTION_CONTEXT_PATH,
  ISSUE_ACTIONS_PATH,
  MAX_ISSUE_ACTION_REQUEST_BYTES,
} from "@octant/contracts/issue-actions";
import { isAgentGrantSession, principalActsAsHostPerson } from "./clientPrincipal";
import type { IssueActionService } from "./issueActions/issueActionService";
import { eventActorForPrincipal } from "./principalEventActor";
import { resolvePrincipalRouteContext } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "./shellRoutes";
import type { WindowAuthorityStore } from "./windowAuthorityStore";

/**
 * The person's own answers to GitHub and Linear issues, and what their
 * controls may offer on one.
 *
 * The click is the approval, so only the host's own person gets here: a local
 * window, or a device they paired at Full. Everybody else is refused before
 * the request is read, a hub-introduced device and an agent's session among
 * them.
 *
 * A request this handler knows never answers 404, which is how a phone tells
 * a computer whose Octant is too old to have these routes.
 */
export function createIssueActionRouteHandler(dependencies: {
  readonly service: Pick<IssueActionService, "act" | "readContext">;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== ISSUE_ACTION_CONTEXT_PATH && url.pathname !== ISSUE_ACTIONS_PATH) {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname) || (origin !== null && !isAllowedRendererOrigin(origin)))
      return failure("invalid", 400, origin);
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== "POST" || url.search !== "") return failure("invalid", 400, origin);
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > MAX_ISSUE_ACTION_REQUEST_BYTES)
      return failure("invalid", 413, origin);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return failure("invalid", 400, origin);
    }
    let context;
    try {
      context = resolvePrincipalRouteContext({
        request,
        body,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch {
      return failure("unauthorized", 401, origin);
    }
    const { authorityEnded, principal } = context;
    if (
      (principal.kind !== "local-window" && principal.kind !== "remote-device") ||
      !principalActsAsHostPerson(principal) ||
      isAgentGrantSession(principal)
    ) {
      return failure("unauthorized", 403, origin);
    }
    try {
      if (url.pathname === ISSUE_ACTION_CONTEXT_PATH) {
        const query = decoded(decodeIssueActionContextQuery, body);
        return query === undefined
          ? failure("invalid", 400, origin)
          : response(await dependencies.service.readContext(query, request.signal), 200, origin);
      }
      const command = decoded(decodeIssueActionCommand, body);
      return command === undefined
        ? failure("invalid", 400, origin)
        : response(
            await dependencies.service.act(
              command,
              eventActorForPrincipal(principal),
              // The host's own window has no pairing to lose, and closing it
              // does not take back what the person sent.
              () => principal.kind === "local-window" || authorityEnded?.aborted === false,
            ),
            200,
            origin,
          );
    } catch {
      return failure("unavailable", 503, origin);
    }
  };
}

function decoded<Value>(decode: (value: unknown) => Value, body: unknown): Value | undefined {
  try {
    return decode(body);
  } catch {
    return undefined;
  }
}

function response(body: unknown, status: number, origin: string | null) {
  return Response.json(body, { status, headers: cors(origin) });
}

const MESSAGES = {
  invalid: "The issue request is invalid.",
  unauthorized: "The issue request is unauthorized.",
  unavailable: "The issue is unavailable.",
} as const;

function failure(category: keyof typeof MESSAGES, status: number, origin: string | null) {
  return response({ category, message: MESSAGES[category] }, status, origin);
}

function cors(origin: string | null) {
  return {
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-octant-window-capability",
    vary: "Origin",
    ...(origin === null ? {} : { "access-control-allow-origin": origin }),
  };
}
