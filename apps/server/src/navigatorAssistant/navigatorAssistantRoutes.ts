import {
  encodeNavigatorOpenRequestList,
  decodeNavigatorProposalDecision,
  decodeNavigatorRemoveFollowingInput,
  decodeNavigatorResolveOpenInput,
  decodeNavigatorSaveFollowingInput,
  type WindowId,
} from "@octant/contracts";
import type { NavigatorFollowedThreads } from "./navigatorFollowedThreads";
import type { NavigatorOpenRequests } from "./navigatorOpenRequests";
import type { NavigatorProposalService } from "./navigatorProposalService";
import type { NavigatorSavedFollowingService } from "./navigatorSavedFollowingService";
import { authenticateRouteWindowId } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import {
  NavigatorAssistantServiceError,
  type NavigatorAssistantService,
} from "./navigatorAssistantService";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const BODY_LIMIT = 1_048_576;

const SNAPSHOT_PATH = "/api/navigator-assistant/snapshot";
const COMMANDS_PATH = "/api/navigator-assistant/commands";
const PROPOSALS_PATH = "/api/navigator-assistant/proposals";
const DECIDE_PROPOSAL_PATH = "/api/navigator-assistant/proposals/decide";
const TAKE_OPENS_PATH = "/api/navigator-assistant/opens/take";
const FOLLOWED_PATH = "/api/navigator-assistant/followed";
const CLEAR_FOLLOWED_PATH = "/api/navigator-assistant/followed/clear";
const SAVED_FOLLOWING_PATH = "/api/navigator-assistant/saved-following";
const SAVED_FOLLOWING_CANDIDATES_PATH = "/api/navigator-assistant/saved-following/candidates";
const SAVED_FOLLOWING_SAVE_PATH = "/api/navigator-assistant/saved-following/save";
const SAVED_FOLLOWING_REMOVE_PATH = "/api/navigator-assistant/saved-following/remove";
const SAVED_FOLLOWING_CLEAR_PATH = "/api/navigator-assistant/saved-following/clear";
const SAVED_FOLLOWING_BRIEFING_PATH = "/api/navigator-assistant/saved-following/briefing";
const SAVED_FOLLOWING_BRIEFING_DISMISS_PATH =
  "/api/navigator-assistant/saved-following/briefing/dismiss";
const SAVED_FOLLOWING_RESOLVE_OPEN_PATH = "/api/navigator-assistant/saved-following/resolve-open";

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

export interface NavigatorAssistantRouteDependencies {
  readonly service: NavigatorAssistantService;
  /** What Navigator asked to do and the person has not answered yet. */
  readonly proposals: Pick<NavigatorProposalService, "list" | "decide">;
  /** What Navigator asked this window to show and it has not shown yet. */
  readonly opens: Pick<NavigatorOpenRequests, "take">;
  /** The threads this window's confirmed cards started or messaged. */
  readonly followed: Pick<NavigatorFollowedThreads, "list" | "clear">;
  /** Durable explicit Saved selections and on-demand briefings. */
  readonly savedFollowing?: Pick<
    NavigatorSavedFollowingService,
    | "readState"
    | "save"
    | "remove"
    | "clear"
    | "requestBriefing"
    | "dismissBriefing"
    | "listCandidates"
    | "resolveOpen"
    | "filterAccessibleRecent"
  >;
  readonly windowAuthorityStore: WindowAuthorityStore;
  /**
   * Authorize the authenticated window for the host-owned Navigator surface.
   *
   * A window capability proves the caller is a live renderer of this host; it
   * says nothing about whether that renderer may drive Navigator. Navigator's
   * conversation is host-owned and its turns are appended on the host's
   * configured model, so a stale or hostile renderer that still holds a
   * capability must not be able to spend the user's provider budget or read
   * the conversation state. Required rather than optional: a host that cannot
   * authorize must not serve Navigator at all.
   */
  readonly authorizeWindow: (input: { readonly windowId: WindowId }) => boolean | Promise<boolean>;
  readonly now?: () => number;
}

/**
 * Navigator's loopback surface.
 *
 * Every endpoint is window-capability authenticated and then authorized
 * before a service is touched: reading the snapshot, posting the one command,
 * listing and answering what Navigator asked to do, and listing or clearing
 * the threads this window's confirmed cards started or messaged. Navigator itself
 * changes nothing here. An answer is the person's: only a confirm from the
 * window whose turn raised the ask acts, through the command path that
 * person's own click takes, and only a local window reaches this surface.
 */
export function createNavigatorAssistantRouteHandler(
  dependencies: NavigatorAssistantRouteDependencies,
) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/navigator-assistant")) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return json({ error: "Navigator API requests must use loopback." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    let windowId: WindowId;
    try {
      windowId = authenticateRouteWindowId({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return json({ error: "Navigator request is unauthorized." }, 401, origin);
      }
      return json({ error: "Navigator request is invalid." }, 400, origin);
    }

    if (
      (request.method === "GET" && url.pathname === SNAPSHOT_PATH) ||
      (request.method === "POST" && url.pathname === COMMANDS_PATH) ||
      (request.method === "GET" && url.pathname === PROPOSALS_PATH) ||
      (request.method === "POST" && url.pathname === DECIDE_PROPOSAL_PATH) ||
      (request.method === "POST" && url.pathname === TAKE_OPENS_PATH) ||
      (request.method === "GET" && url.pathname === FOLLOWED_PATH) ||
      (request.method === "POST" && url.pathname === CLEAR_FOLLOWED_PATH) ||
      (request.method === "GET" && url.pathname === SAVED_FOLLOWING_PATH) ||
      (request.method === "GET" && url.pathname === SAVED_FOLLOWING_CANDIDATES_PATH) ||
      (request.method === "POST" && url.pathname === SAVED_FOLLOWING_SAVE_PATH) ||
      (request.method === "POST" && url.pathname === SAVED_FOLLOWING_REMOVE_PATH) ||
      (request.method === "POST" && url.pathname === SAVED_FOLLOWING_CLEAR_PATH) ||
      (request.method === "POST" && url.pathname === SAVED_FOLLOWING_BRIEFING_PATH) ||
      (request.method === "POST" && url.pathname === SAVED_FOLLOWING_BRIEFING_DISMISS_PATH) ||
      (request.method === "POST" && url.pathname === SAVED_FOLLOWING_RESOLVE_OPEN_PATH)
    ) {
      // Authorize before the service is reached, so an unauthorized caller
      // cannot create the Navigator conversation or spend a provider turn.
      if (!(await dependencies.authorizeWindow({ windowId }))) {
        return json({ error: "Navigator is not authorized for this window." }, 403, origin);
      }
    }

    if (request.method === "GET" && url.pathname === SNAPSHOT_PATH) {
      try {
        return json(dependencies.service.snapshot(windowId), 200, origin);
      } catch {
        return json({ error: "Navigator is unavailable." }, 500, origin);
      }
    }

    if (request.method === "POST" && url.pathname === TAKE_OPENS_PATH) {
      return json(
        encodeNavigatorOpenRequestList({
          kind: "navigator-open-list",
          opens: dependencies.opens.take(windowId),
        }),
        200,
        origin,
      );
    }

    if (
      (request.method === "GET" && url.pathname === FOLLOWED_PATH) ||
      (request.method === "POST" && url.pathname === CLEAR_FOLLOWED_PATH)
    ) {
      if (request.method === "POST") dependencies.followed.clear(windowId);
      const raw = dependencies.followed.list(windowId);
      const threads =
        dependencies.savedFollowing === undefined
          ? raw
          : await dependencies.savedFollowing.filterAccessibleRecent(windowId, raw);
      return json({ kind: "navigator-followed-list", threads }, 200, origin);
    }

    if (
      url.pathname === SAVED_FOLLOWING_PATH ||
      url.pathname === SAVED_FOLLOWING_CANDIDATES_PATH ||
      url.pathname === SAVED_FOLLOWING_SAVE_PATH ||
      url.pathname === SAVED_FOLLOWING_REMOVE_PATH ||
      url.pathname === SAVED_FOLLOWING_CLEAR_PATH ||
      url.pathname === SAVED_FOLLOWING_BRIEFING_PATH ||
      url.pathname === SAVED_FOLLOWING_BRIEFING_DISMISS_PATH ||
      url.pathname === SAVED_FOLLOWING_RESOLVE_OPEN_PATH
    ) {
      const saved = dependencies.savedFollowing;
      if (saved === undefined) {
        return json({ error: "Saved following is unavailable on this host." }, 503, origin);
      }
      try {
        if (request.method === "GET" && url.pathname === SAVED_FOLLOWING_PATH) {
          return json(await saved.readState(windowId), 200, origin);
        }
        if (request.method === "GET" && url.pathname === SAVED_FOLLOWING_CANDIDATES_PATH) {
          return json(await saved.listCandidates(windowId), 200, origin);
        }
        if (request.method === "POST" && url.pathname === SAVED_FOLLOWING_SAVE_PATH) {
          const body = await readJson(request);
          if (body.kind === "too-large") {
            return json({ error: "Request body is too large." }, 413, origin);
          }
          let parsed: ReturnType<typeof decodeNavigatorSaveFollowingInput>;
          try {
            if (body.kind === "invalid") throw new Error();
            parsed = decodeNavigatorSaveFollowingInput(body.value);
          } catch {
            return json({ error: "The saved following target is invalid." }, 400, origin);
          }
          return json(await saved.save(windowId, parsed.target), 200, origin);
        }
        if (request.method === "POST" && url.pathname === SAVED_FOLLOWING_REMOVE_PATH) {
          const body = await readJson(request);
          if (body.kind === "too-large") {
            return json({ error: "Request body is too large." }, 413, origin);
          }
          let parsed: ReturnType<typeof decodeNavigatorRemoveFollowingInput>;
          try {
            if (body.kind === "invalid") throw new Error();
            parsed = decodeNavigatorRemoveFollowingInput(body.value);
          } catch {
            return json({ error: "The saved following selection ID is invalid." }, 400, origin);
          }
          return json(await saved.remove(windowId, parsed.selectionId), 200, origin);
        }
        if (request.method === "POST" && url.pathname === SAVED_FOLLOWING_CLEAR_PATH) {
          return json(await saved.clear(windowId), 200, origin);
        }
        if (request.method === "POST" && url.pathname === SAVED_FOLLOWING_BRIEFING_PATH) {
          return json(await saved.requestBriefing(windowId), 200, origin);
        }
        if (request.method === "POST" && url.pathname === SAVED_FOLLOWING_BRIEFING_DISMISS_PATH) {
          return json(await saved.dismissBriefing(windowId), 200, origin);
        }
        if (request.method === "POST" && url.pathname === SAVED_FOLLOWING_RESOLVE_OPEN_PATH) {
          const body = await readJson(request);
          if (body.kind === "too-large") {
            return json({ error: "Request body is too large." }, 413, origin);
          }
          let parsed: ReturnType<typeof decodeNavigatorResolveOpenInput>;
          try {
            if (body.kind === "invalid") throw new Error();
            parsed = decodeNavigatorResolveOpenInput(body.value);
          } catch {
            return json({ error: "The saved following open target is invalid." }, 400, origin);
          }
          return json(await saved.resolveOpen(windowId, parsed), 200, origin);
        }
      } catch (error) {
        if (error instanceof NavigatorAssistantServiceError) {
          return json(
            {
              error: error.message,
              category: error.category,
              ...(error.settingsTarget === undefined
                ? {}
                : { settingsTarget: error.settingsTarget }),
            },
            statusFor(error.category),
            origin,
          );
        }
        return json({ error: "Navigator saved following request failed." }, 500, origin);
      }
    }

    if (request.method === "GET" && url.pathname === PROPOSALS_PATH) {
      return json(
        {
          kind: "navigator-proposal-list",
          proposals: dependencies.proposals.list(windowId),
        },
        200,
        origin,
      );
    }

    if (request.method === "POST" && url.pathname === DECIDE_PROPOSAL_PATH) {
      const body = await readJson(request);
      if (body.kind === "too-large") {
        return json({ error: "Request body is too large." }, 413, origin);
      }
      let decision: ReturnType<typeof decodeNavigatorProposalDecision>;
      try {
        if (body.kind === "invalid") throw new Error();
        decision = decodeNavigatorProposalDecision(body.value);
      } catch {
        return json({ error: "The answer is invalid." }, 400, origin);
      }
      return json(await dependencies.proposals.decide(windowId, decision), 200, origin);
    }

    if (request.method === "POST" && url.pathname === COMMANDS_PATH) {
      const body = await readJson(request);
      if (body.kind === "too-large") {
        return json({ error: "Request body is too large." }, 413, origin);
      }
      if (body.kind === "invalid") {
        return json({ error: "Request body must be valid JSON." }, 400, origin);
      }
      try {
        return json(await dependencies.service.execute(windowId, body.value), 200, origin);
      } catch (error) {
        if (error instanceof NavigatorAssistantServiceError) {
          return json(
            {
              error: error.message,
              category: error.category,
              ...(error.settingsTarget === undefined
                ? {}
                : { settingsTarget: error.settingsTarget }),
            },
            statusFor(error.category),
            origin,
          );
        }
        return json({ error: "Navigator command failed." }, 500, origin);
      }
    }

    return json({ error: "Not found." }, 404, origin);
  };
}

/**
 * `unconfigured` is a 409: the request was well-formed and authorized, and the
 * host is simply not set up to answer it yet. The body carries the settings
 * deep link that fixes it, so the surface offers the fix rather than a dead end.
 */
function statusFor(category: NavigatorAssistantServiceError["category"]): number {
  switch (category) {
    case "invalid":
      return 400;
    case "unconfigured":
    case "conflict":
      return 409;
    case "unavailable":
      return 503;
  }
}

async function readJson(
  request: Request,
): Promise<
  | { readonly kind: "ok"; readonly value: unknown }
  | { readonly kind: "invalid" }
  | { readonly kind: "too-large" }
> {
  const raw = await request.arrayBuffer();
  if (raw.byteLength > BODY_LIMIT) return { kind: "too-large" };
  try {
    return { kind: "ok", value: JSON.parse(new TextDecoder().decode(raw)) as unknown };
  } catch {
    return { kind: "invalid" };
  }
}
