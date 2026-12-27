import {
  decodeArtifactLibraryClaudeCopyRequest,
  decodeArtifactLibraryClaudeSnapshotRequest,
  decodeArtifactLibraryClaudeSnapshotResult,
  decodeArtifactLibraryQuery,
  type ArtifactLibraryClaudeCopyRequest,
} from "@octant/contracts/artifact-library";
import {
  decodeCanvasHtmlImportResult,
  type CanvasHtmlImportResult,
} from "@octant/contracts/canvas-cards";
import {
  decodeCanvasTagCommandResult,
  decodeMediaArtifactTagCommandResult,
  type PublishedSnapshotRunRequest,
  type ThreadPublishedSnapshot,
  type WindowId,
} from "@octant/contracts";
import type { ArtifactLibraryService } from "./canvas/artifactLibraryService";
import type { CanvasTagService, MediaArtifactTagService } from "./canvas/canvasTagService";
import { principalActsAsHostPerson, type ClientPrincipal } from "./clientPrincipal";
import { eventActorForPrincipal } from "./principalEventActor";
import { authenticateRouteWindowId, readPrincipalRouteContext } from "./principalRouteContext";
import { isLoopbackHostname } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

const METHODS = "POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";

export interface ArtifactLibraryRouteDependencies {
  readonly library: ArtifactLibraryService;
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** Filing tags onto a Canvas from the library. Absent on hosts without it. */
  readonly tags?: CanvasTagService;
  /** Filing tags onto generated images and videos from the library. */
  readonly mediaTags?: MediaArtifactTagService;
  /**
   * The copy a thread's tool call kept of the file it published, read under
   * that thread's own read check for the window. Absent: no Claude page shows
   * its snapshot from the library.
   */
  readonly findPublishedSnapshot?: (
    windowId: WindowId,
    request: PublishedSnapshotRunRequest,
  ) => Promise<ThreadPublishedSnapshot | undefined>;
  /**
   * Copies a Claude page's kept HTML snapshot into a new Canvas in the
   * publishing thread's Project, under that thread's read check for the
   * window and the HTML importer's create authority. Absent: the library
   * offers no Copy into Canvas.
   */
  readonly copyClaudePage?: (
    windowId: WindowId,
    request: ArtifactLibraryClaudeCopyRequest,
  ) => Promise<CanvasHtmlImportResult>;
  readonly now?: () => number;
}

/**
 * The artifact library surface: one read, POST because it carries a query.
 *
 * The route decides nothing about scope. It refuses a caller the transport did
 * not authenticate and hands the query to the service, which decides which
 * Projects this principal may see artifacts from.
 */
export function createArtifactLibraryRouteHandler(deps: ArtifactLibraryRouteDependencies) {
  const now = deps.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (
      url.pathname !== "/api/artifacts/library" &&
      url.pathname !== "/api/artifacts/tag" &&
      url.pathname !== "/api/artifacts/claude-snapshot" &&
      url.pathname !== "/api/artifacts/claude-copy"
    ) {
      return undefined;
    }

    if (!isLoopbackHostname(url.hostname)) {
      return failure(
        url.pathname === "/api/artifacts/tag"
          ? "Artifact tag requests must use loopback."
          : "Artifact library requests must use loopback.",
        400,
        null,
      );
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failure("Renderer origin is not allowed.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "POST") return undefined;

    // The gateway binds a principal for a forwarded remote request; a request
    // that arrived at the loopback listener on its own is the local window,
    // proved by its capability. Neither identity can come from the body.
    let principal: ClientPrincipal;
    let scopeId: WindowId;
    try {
      const bound = readPrincipalRouteContext(request);
      if (bound === undefined) {
        scopeId = authenticateRouteWindowId({
          request,
          store: deps.windowAuthorityStore,
          now: now(),
        });
        principal = { kind: "local-window", windowId: scopeId, capabilityGeneration: 0 };
      } else {
        principal = bound.principal;
        scopeId = bound.scopeId;
      }
    } catch (error) {
      return error instanceof WindowAuthorityError
        ? failure(
            url.pathname === "/api/artifacts/tag"
              ? "Artifact tag change is unauthorized."
              : "Artifact library read is unauthorized.",
            401,
            origin,
          )
        : failure(
            url.pathname === "/api/artifacts/tag"
              ? "Artifact tag change is invalid."
              : "Artifact library read is invalid.",
            400,
            origin,
          );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return failure(
        url.pathname === "/api/artifacts/tag"
          ? "Artifact tag command is invalid."
          : "Artifact library query is invalid.",
        400,
        origin,
      );
    }
    if (url.pathname === "/api/artifacts/claude-snapshot") {
      // A snapshot is a thread's content, so only a window on this host reads
      // it, through the thread's own read check; a paired device sees the
      // page's card and opens it on claude.ai.
      let snapshotRequest: PublishedSnapshotRunRequest;
      try {
        snapshotRequest = decodeArtifactLibraryClaudeSnapshotRequest(body);
      } catch {
        return failure("Claude page snapshot request is invalid.", 400, origin);
      }
      if (!principalActsAsHostPerson(principal) || deps.findPublishedSnapshot === undefined) {
        return json(decodeArtifactLibraryClaudeSnapshotResult({ kind: "unavailable" }), origin);
      }
      const snapshot = await deps
        .findPublishedSnapshot(scopeId, snapshotRequest)
        .catch(() => undefined);
      return json(
        decodeArtifactLibraryClaudeSnapshotResult(
          snapshot === undefined ? { kind: "unavailable" } : { kind: "claude-snapshot", snapshot },
        ),
        origin,
      );
    }
    if (url.pathname === "/api/artifacts/claude-copy") {
      let copyRequest: ArtifactLibraryClaudeCopyRequest;
      try {
        copyRequest = decodeArtifactLibraryClaudeCopyRequest(body);
      } catch {
        return failure("Copy into Artifacts request is invalid.", 400, origin);
      }
      if (!principalActsAsHostPerson(principal) || deps.copyClaudePage === undefined) {
        return json(
          decodeCanvasHtmlImportResult({
            kind: "denied",
            denialCode: "unavailable",
            message: "Copying into Artifacts is available only on this computer.",
          }),
          origin,
        );
      }
      const result = await deps
        .copyClaudePage(scopeId, copyRequest)
        .catch((): CanvasHtmlImportResult => ({
          kind: "denied",
          denialCode: "unavailable",
          message: "The page could not be copied into an artifact.",
        }));
      return json(decodeCanvasHtmlImportResult(result), origin);
    }
    if (url.pathname === "/api/artifacts/tag") {
      const kind =
        typeof body === "object" && body !== null && "kind" in body
          ? (body as { kind?: unknown }).kind
          : undefined;
      if (kind === "media-artifact-tag-add" || kind === "media-artifact-tag-remove") {
        const mediaTags = deps.mediaTags;
        if (mediaTags === undefined) {
          return json(
            decodeMediaArtifactTagCommandResult({
              kind: "denied",
              denialCode: "unavailable",
              message: "Artifact tags are unavailable on this host.",
            }),
            origin,
          );
        }
        return json(
          decodeMediaArtifactTagCommandResult(
            principal.kind === "remote-device" && principalActsAsHostPerson(principal)
              ? mediaTags.change(body, "local-window", eventActorForPrincipal(principal))
              : mediaTags.change(
                  body,
                  principalActsAsHostPerson(principal) ? "local-window" : "remote-device",
                ),
          ),
          origin,
        );
      }
      const tags = deps.tags;
      if (tags === undefined) {
        return json(
          decodeCanvasTagCommandResult({
            kind: "denied",
            denialCode: "unavailable",
            message: "Artifact tags are unavailable on this host.",
          }),
          origin,
        );
      }
      return json(
        decodeCanvasTagCommandResult(
          principal.kind === "remote-device" && principalActsAsHostPerson(principal)
            ? tags.change(body, "local-window", eventActorForPrincipal(principal))
            : tags.change(
                body,
                principalActsAsHostPerson(principal) ? "local-window" : "remote-device",
              ),
        ),
        origin,
      );
    }
    try {
      const query = decodeArtifactLibraryQuery(body);
      return json(deps.library.list(query, principal), origin);
    } catch {
      return failure("Artifact library query is invalid.", 400, origin);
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
