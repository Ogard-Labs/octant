import type { ShipTarget, WindowId } from "@octant/contracts";
import { authenticateRouteWindowId } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { ShipService } from "./shipService";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const BODY_LIMIT = 1_048_576;

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

export interface ShipRouteDependencies {
  readonly service: ShipService;
  readonly windowAuthorityStore: WindowAuthorityStore;
  /**
   * Resolve and authorize the checkout thread a ship command names.
   *
   * A window capability proves the caller is a live renderer of this host and
   * says nothing about which checkout it may publish from. Required rather than
   * optional: a host that cannot authorize must not serve publication at all.
   */
  readonly authorizeThread: (input: {
    readonly threadId: string;
    readonly windowId: WindowId;
  }) => boolean | Promise<boolean>;
  /**
   * Optional Project scope filter for target/receipt reads and target mutations
   * that do not carry a `threadId` (binding credentials or toggling enablement).
   */
  readonly authorizeProject?: (input: {
    readonly projectId: string;
    readonly windowId: WindowId;
  }) => boolean | Promise<boolean>;
  /**
   * Returns false for paired/remote device scopes so per-act approvals, builds,
   * and publication remain local-window-only.
   */
  readonly isLocalWindow?: (windowId: WindowId) => boolean;
  readonly now?: () => number;
}

export function createShipRouteHandler(dependencies: ShipRouteDependencies) {
  const now = dependencies.now ?? Date.now;

  const canSeeTarget = async (target: ShipTarget, windowId: WindowId): Promise<boolean> => {
    if (target.projectId === undefined || dependencies.authorizeProject === undefined) return true;
    return dependencies.authorizeProject({ projectId: String(target.projectId), windowId });
  };

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/ship")) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return json({ error: "Ship requests must use loopback." }, 400, null);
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
        return json({ error: "Ship request is unauthorized." }, 401, origin);
      }
      return json({ error: "Ship request is invalid." }, 400, origin);
    }

    const localWindow = dependencies.isLocalWindow?.(windowId) ?? true;

    if (request.method === "GET" && url.pathname === "/api/ship/targets") {
      const visible: ShipTarget[] = [];
      for (const target of dependencies.service.targets()) {
        if (await canSeeTarget(target, windowId)) visible.push(target);
      }
      return json({ targets: visible }, 200, origin);
    }

    if (request.method === "GET" && url.pathname === "/api/ship/receipts") {
      const targetId = url.searchParams.get("targetId") ?? undefined;
      const visibleIds = new Set<string>();
      for (const target of dependencies.service.targets()) {
        if (await canSeeTarget(target, windowId)) visibleIds.add(String(target.id));
      }
      const receipts = dependencies.service
        .receipts(targetId)
        .filter((receipt) => visibleIds.has(String(receipt.targetId)));
      return json({ receipts }, 200, origin);
    }

    if (request.method === "POST" && url.pathname === "/api/ship/builds") {
      if (!localWindow) {
        return json(
          { error: "Delivery builds require a local window on this computer." },
          403,
          origin,
        );
      }
      const parsed = await parseJsonBody(request, origin);
      if ("response" in parsed) return parsed.response;
      const threadId = commandThreadId(parsed.value);
      if (threadId === undefined || !(await dependencies.authorizeThread({ threadId, windowId }))) {
        return json({ error: "Ship request is not authorized for this thread." }, 403, origin);
      }
      return json(await dependencies.service.observeBuild(parsed.value, { windowId }), 200, origin);
    }

    if (request.method === "POST" && url.pathname === "/api/ship/approvals") {
      if (!localWindow) {
        return json(
          { error: "Delivery approvals require a local window on this computer." },
          403,
          origin,
        );
      }
      const parsed = await parseJsonBody(request, origin);
      if ("response" in parsed) return parsed.response;
      const threadId = commandThreadId(parsed.value);
      if (threadId === undefined || !(await dependencies.authorizeThread({ threadId, windowId }))) {
        return json({ error: "Ship request is not authorized for this thread." }, 403, origin);
      }
      const result = await dependencies.service.approve(parsed.value, { windowId });
      return json(result, result.kind === "ship-approved" ? 201 : 200, origin);
    }

    if (request.method === "POST" && url.pathname === "/api/ship/commands") {
      if (!localWindow) {
        return json(
          { error: "Delivery commands require a local window on this computer." },
          403,
          origin,
        );
      }
      const parsed = await parseJsonBody(request, origin);
      if ("response" in parsed) return parsed.response;
      // A command that acts on a checkout names a thread, and that thread is
      // authorized here rather than inside the service, so a caller can never
      // publish from a checkout its window may not reach.
      const threadId = commandThreadId(parsed.value);
      if (threadId !== undefined && !(await dependencies.authorizeThread({ threadId, windowId }))) {
        return json({ error: "Ship request is not authorized for this thread." }, 403, origin);
      }
      const targetId = commandTargetId(parsed.value);
      if (targetId !== undefined) {
        const target = dependencies.service
          .targets()
          .find((candidate) => String(candidate.id) === targetId);
        if (target !== undefined && !(await canSeeTarget(target, windowId))) {
          return json({ error: "Ship request is not authorized for this target." }, 403, origin);
        }
      }
      return json(await dependencies.service.execute(parsed.value, { windowId }), 200, origin);
    }

    return json({ error: "Not found." }, 404, origin);
  };
}

async function parseJsonBody(
  request: Request,
  origin: string | null,
): Promise<{ readonly value: unknown } | { readonly response: Response }> {
  const text = await request.text();
  if (text.length > BODY_LIMIT) {
    return { response: json({ error: "Request body is too large." }, 413, origin) };
  }
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return { response: json({ error: "Request body must be valid JSON." }, 400, origin) };
  }
}

/** The thread a ship command names, when it names one at all. */
function commandThreadId(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const threadId = (value as { readonly threadId?: unknown }).threadId;
  return typeof threadId === "string" && threadId.length > 0 ? threadId : undefined;
}

/** The target a ship command names, when it names one at all. */
function commandTargetId(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const targetId = (value as { readonly targetId?: unknown }).targetId;
  return typeof targetId === "string" && targetId.length > 0 ? targetId : undefined;
}
