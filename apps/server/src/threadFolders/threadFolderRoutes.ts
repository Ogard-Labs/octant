import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { ThreadRoute } from "@octant/contracts";
import {
  decodeThreadFolderCommand,
  decodeThreadFolderProposalDecisionRequest,
  decodeThreadFolderRelatedSuggestionsRequest,
  decodeThreadFolderRulePreviewRequest,
  decodeThreadFolderUndoRequest,
  type ThreadFolderCommand,
} from "@octant/contracts/thread-folders";
import { Schema } from "effect";
import { principalActsAsHostPerson } from "../clientPrincipal";
import { eventActorForPrincipal } from "../principalEventActor";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import { ThreadFolderServiceError, type ThreadFolderServiceApi } from "./threadFolderService";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const isMode = Schema.is(ThreadRoute);

/** A rule files threads the person never touched, so no device sets one. */
const setsFolderRule = (command: ThreadFolderCommand): boolean =>
  command.kind === "save-folder-rule" ||
  (command.kind === "create-folder" && command.rule !== undefined);

export interface ThreadFolderRouteDependencies {
  readonly service: ThreadFolderServiceApi;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
  readonly allowedRendererHttpOrigin?: string | null;
}

/**
 * The person's sidebar folders. A window on this computer and a device its
 * own person paired are that person. Every other caller is refused, a read
 * included: a folder's name is the person's own words. The private listener
 * forwards the list and its commands alone, so rule previews, proposals and
 * undo stay with this computer's windows.
 */
export function createThreadFolderRouteHandler(dependencies: ThreadFolderRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const allowedHttpOrigin = dependencies.allowedRendererHttpOrigin;

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const isRoute =
      url.pathname === "/api/thread-folders" ||
      url.pathname === "/api/thread-folders/commands" ||
      url.pathname === "/api/thread-folders/rule-preview" ||
      url.pathname === "/api/thread-folders/related-suggestions" ||
      url.pathname === "/api/thread-folders/proposals" ||
      url.pathname === "/api/thread-folders/proposals/decide" ||
      url.pathname === "/api/thread-folders/undo";
    if (!isRoute) return undefined;

    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failure(
        "unsupported",
        "Thread folder requests must use loopback.",
        400,
        origin,
        allowedHttpOrigin,
      );
    }
    if (origin !== null && !isAllowedRendererOrigin(origin, allowedHttpOrigin)) {
      return failure(
        "unsupported",
        "Renderer origin is not allowed.",
        400,
        null,
        allowedHttpOrigin,
      );
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin, allowedHttpOrigin) });
    }

    let caller;
    try {
      caller = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      const category =
        error instanceof WindowAuthorityError && error.category === "invalid"
          ? "invalid"
          : "unauthorized";
      return failure(
        category,
        "Thread folder request is unauthorized.",
        category === "invalid" ? 400 : 401,
        origin,
        allowedHttpOrigin,
      );
    }
    const { principal, scopeId: windowId } = caller;
    if (!principalActsAsHostPerson(principal)) {
      return failure(
        "unauthorized",
        "Groups can be seen and changed only by you, from a window on this computer or a device you paired.",
        403,
        origin,
        allowedHttpOrigin,
      );
    }

    try {
      if (url.pathname === "/api/thread-folders") {
        if (request.method !== "GET") {
          return failure(
            "unsupported",
            "HTTP method is not supported for this route.",
            405,
            origin,
            allowedHttpOrigin,
          );
        }
        const modeParam = url.searchParams.get("mode") ?? THREAD_ROUTE.checkout;
        if (!isMode(modeParam)) {
          return failure(
            "invalid",
            "Mode must be chat, work, or code.",
            400,
            origin,
            allowedHttpOrigin,
          );
        }
        return json(dependencies.service.readState(modeParam), 200, origin, allowedHttpOrigin);
      }

      if (url.pathname === "/api/thread-folders/proposals") {
        if (request.method !== "GET") {
          return failure(
            "unsupported",
            "HTTP method is not supported for this route.",
            405,
            origin,
            allowedHttpOrigin,
          );
        }
        const modeParam = url.searchParams.get("mode");
        if (modeParam !== null && !isMode(modeParam)) {
          return failure(
            "invalid",
            "Mode must be chat, work, or code.",
            400,
            origin,
            allowedHttpOrigin,
          );
        }
        const proposals = dependencies.service.listProposals(
          windowId,
          modeParam === null ? undefined : modeParam,
        );
        return json({ proposals }, 200, origin, allowedHttpOrigin);
      }

      if (request.method !== "POST") {
        return failure(
          "unsupported",
          "HTTP method is not supported for this route.",
          405,
          origin,
          allowedHttpOrigin,
        );
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return failure(
          "invalid",
          "Thread folder request body must be valid JSON.",
          400,
          origin,
          allowedHttpOrigin,
        );
      }

      if (url.pathname === "/api/thread-folders/commands") {
        let command;
        try {
          command = decodeThreadFolderCommand(body);
        } catch {
          return failure(
            "invalid",
            "Thread folder command is invalid.",
            400,
            origin,
            allowedHttpOrigin,
          );
        }
        if (principal.kind === "remote-device" && setsFolderRule(command)) {
          return failure(
            "unauthorized",
            "Folder rules are set at the computer that keeps the folders.",
            403,
            origin,
            allowedHttpOrigin,
          );
        }
        return json(
          dependencies.service.execute(command, eventActorForPrincipal(principal)),
          200,
          origin,
          allowedHttpOrigin,
        );
      }

      if (url.pathname === "/api/thread-folders/rule-preview") {
        let previewRequest;
        try {
          previewRequest = decodeThreadFolderRulePreviewRequest(body);
        } catch {
          return failure(
            "invalid",
            "Folder rule preview request is invalid.",
            400,
            origin,
            allowedHttpOrigin,
          );
        }
        return json(
          dependencies.service.previewRule(previewRequest),
          200,
          origin,
          allowedHttpOrigin,
        );
      }

      if (url.pathname === "/api/thread-folders/related-suggestions") {
        let suggestionRequest;
        try {
          suggestionRequest = decodeThreadFolderRelatedSuggestionsRequest(body);
        } catch {
          return failure(
            "invalid",
            "Related threads suggestion request is invalid.",
            400,
            origin,
            allowedHttpOrigin,
          );
        }
        return json(
          dependencies.service.suggestRelated(suggestionRequest),
          200,
          origin,
          allowedHttpOrigin,
        );
      }

      if (url.pathname === "/api/thread-folders/proposals/decide") {
        let decision;
        try {
          decision = decodeThreadFolderProposalDecisionRequest(body);
        } catch {
          return failure(
            "invalid",
            "Folder proposal decision is invalid.",
            400,
            origin,
            allowedHttpOrigin,
          );
        }
        return json(
          dependencies.service.decideProposal(windowId, decision),
          200,
          origin,
          allowedHttpOrigin,
        );
      }

      let undoRequest;
      try {
        undoRequest = decodeThreadFolderUndoRequest(body);
      } catch {
        return failure(
          "invalid",
          "Folder undo request is invalid.",
          400,
          origin,
          allowedHttpOrigin,
        );
      }
      return json(dependencies.service.undo(undoRequest), 200, origin, allowedHttpOrigin);
    } catch (error) {
      if (error instanceof ThreadFolderServiceError) {
        const status =
          error.category === "disabled"
            ? 403
            : error.category === "not-found"
              ? 404
              : error.category === "conflict"
                ? 409
                : error.category === "unavailable"
                  ? 503
                  : 400;
        return failure(error.category, error.message, status, origin, allowedHttpOrigin);
      }
      return failure(
        "unavailable",
        "Octant thread folder service is unavailable.",
        503,
        origin,
        allowedHttpOrigin,
      );
    }
  };
}

function failure(
  category: string,
  message: string,
  status: number,
  origin: string | null,
  allowedHttpOrigin?: string | null,
): Response {
  return Response.json(
    { category, message },
    { status, headers: corsHeaders(origin, allowedHttpOrigin) },
  );
}

function json(
  body: unknown,
  status: number,
  origin: string | null,
  allowedHttpOrigin?: string | null,
): Response {
  return Response.json(body, { status, headers: corsHeaders(origin, allowedHttpOrigin) });
}

function corsHeaders(origin: string | null, allowedHttpOrigin?: string | null): Headers {
  const headers = new Headers({
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    vary: "Origin",
  });
  if (origin !== null && isAllowedRendererOrigin(origin, allowedHttpOrigin)) {
    headers.set("access-control-allow-origin", origin);
  }
  return headers;
}
