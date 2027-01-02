import { decodeArtifactRoutingCommand } from "@octant/contracts/artifact-rules";
import { DeliveryRefusal, type ArtifactDeliveryService } from "./canvas/artifactDeliveryService";
import { decodeArtifactMirrorCommand } from "@octant/contracts/artifact-mirror";
import type { ArtifactMirrorService } from "./canvas/artifactMirrorService";
import type { ClientPrincipal } from "./clientPrincipal";
import { eventActorForPrincipal } from "./principalEventActor";
import {
  authenticateRoutePrincipal,
  boundPrincipalIsRestricted,
  retainRouteAdmissionCurrent,
} from "./principalRouteContext";
import { readBoundedResponseBody } from "./extensions/boundedResponseBody";
import { isLoopbackHostname, isLocalRendererOrigin } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";

export interface ArtifactMirrorRouteDependencies {
  readonly mirror: ArtifactMirrorService;
  readonly delivery?: ArtifactDeliveryService;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
  readonly allowedRendererHttpOrigin?: string | null | undefined;
}

/**
 * Where artifacts are mirrored, and the one command that takes an edited file
 * back in.
 *
 * Reading the setting is ordinary. Changing it is not: it names a folder on
 * this machine, so it stays with the person at the machine. A paired device is
 * refused here rather than at the service, because a remote caller has no
 * business naming a local path at all — and re-import is refused for the same
 * reason, since it reads a file only the host can see.
 */
export function createArtifactMirrorRouteHandler(deps: ArtifactMirrorRouteDependencies) {
  const now = deps.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const routes = url.pathname === "/api/artifacts/destinations";
    if (!routes && url.pathname !== "/api/artifacts/mirror") return undefined;

    if (!isLoopbackHostname(url.hostname)) {
      return failure("Artifact mirror requests must use loopback.", 400, null);
    }
    if (
      origin !== null &&
      !(routes
        ? isLocalRendererOrigin(origin, url, deps.allowedRendererHttpOrigin)
        : isAllowedOrigin(origin))
    ) {
      return failure("Renderer origin is not allowed.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    // Existing mirror settings admit the host person's paired device. New
    // destination rules additionally require a physical local window.
    if (boundPrincipalIsRestricted(request)) {
      return failure("Artifact mirroring is settled on the host.", 403, origin);
    }
    let principal: ClientPrincipal;
    let context;
    try {
      context = authenticateRoutePrincipal({
        request,
        store: deps.windowAuthorityStore,
        now: now(),
      });
      principal = context.principal;
    } catch (error) {
      return error instanceof WindowAuthorityError
        ? failure("Artifact mirror request is unauthorized.", 401, origin)
        : failure("Artifact mirror request is invalid.", 400, origin);
    }

    if (routes) {
      if (principal.kind !== "local-window" || !deps.delivery)
        return failure("Manage storage on this computer.", 403, origin);
      const current = retainRouteAdmissionCurrent({
        request,
        store: deps.windowAuthorityStore,
        context,
        now,
      });
      if (!current()) return failure("Storage access ended.", 403, origin);
      await deps.delivery.ready();
      if (!current()) return failure("Storage access ended.", 403, origin);
      if (request.method === "GET") return json(deps.delivery.view(), origin);
      if (request.method !== "POST") return undefined;
      let command;
      try {
        const bytes = await readBoundedResponseBody(
          new Response(request.body, { headers: request.headers }),
          16384,
          "Rule too large",
        );
        command = decodeArtifactRoutingCommand(
          JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        );
      } catch {
        return failure("Check the rule and destination settings.", 400, origin);
      }
      try {
        if (!current()) return failure("Storage access ended.", 403, origin);
        const result = await deps.delivery.execute(command, principal.windowId, current);
        if (!current()) return failure("Storage access ended.", 403, origin);
        return json(result, origin);
      } catch (error) {
        return failure(
          error instanceof DeliveryRefusal
            ? error.message
            : "The storage rule could not be saved. Check the destination and try again.",
          409,
          origin,
        );
      }
    }
    if (request.method === "GET") return json(deps.mirror.view(), origin);
    if (request.method !== "POST") return undefined;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return failure("Artifact mirror command is invalid.", 400, origin);
    }
    let command: ReturnType<typeof decodeArtifactMirrorCommand>;
    try {
      command = decodeArtifactMirrorCommand(body);
    } catch {
      return failure("Artifact mirror command is invalid.", 400, origin);
    }
    try {
      const actor =
        principal.kind === "remote-device" ? eventActorForPrincipal(principal) : undefined;
      return json(
        actor === undefined
          ? await deps.mirror.execute(command)
          : await deps.mirror.execute(command, actor),
        origin,
      );
    } catch {
      return failure("Artifact mirror command failed.", 500, origin);
    }
  };
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "access-control-allow-origin": origin ?? "",
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    "access-control-expose-headers": "content-type",
  };
}

function json(body: unknown, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function failure(message: string, status: number, origin: string | null): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return isLoopbackHostname(url.hostname) || url.protocol === "file:";
  } catch {
    return false;
  }
}
