import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodePreviewTextRequest, decodePreviewTextReply } from "@octant/contracts/previews";
import {
  decodePreviewCancelReply,
  type PreviewCodeFileRequest,
  decodePreviewCodeFileRequest,
  decodePreviewTarget,
  decodePreviewChunksReply,
  decodePreviewChunksRequest,
  decodePreviewCancelRequest,
  decodePreviewHandoffReply,
  decodePreviewHandoffRequest,
  decodePreviewOpenRequest,
  decodePreviewOutcome,
  decodePreviewRefreshRequest,
  type PreviewCancelReply,
  type PreviewChunksReply,
  type PreviewHandoffReply,
  type PreviewOutcome,
  type PreviewTarget,
} from "@octant/contracts/previews";
import type { ProjectId } from "@octant/contracts/projects";
import type {
  ThreadId,
  ThreadRoute,
  ShellBootstrap,
  WindowId,
  WorkspaceLayoutNode,
} from "@octant/contracts";
import type { PreviewPosture } from "@octant/domain";
import { activePaneContext, windowAdmitsProject } from "@octant/domain/shell-policy";
import { principalActsAsHostPerson, type ClientPrincipal } from "./clientPrincipal";
import {
  authenticateRoutePrincipal,
  authenticateRouteWindowId,
  readPrincipalRouteContext,
  retainRouteAdmissionCurrent,
} from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";
import type { ProjectService } from "./projectService";
import type { PreviewAuthorityContext, PreviewService } from "./preview/previewService";

const JSON_BODY_LIMIT = 1_048_576;
const METHODS = "POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";

export interface PreviewRouteDependencies {
  readonly service: PreviewService;
  readonly codeFile?: (
    windowId: WindowId,
    request: PreviewCodeFileRequest,
  ) => Promise<PreviewTarget | undefined>;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly projects: Pick<ProjectService, "bootstrap">;
  readonly activeContextResolver: (
    windowId: WindowId,
    target?: PreviewTarget,
  ) => PreviewActiveContext | undefined | Promise<PreviewActiveContext | undefined>;
  readonly hostId: PreviewAuthorityContext["activeHostId"];
  readonly postureResolver?: (
    windowId: WindowId,
    projectId: ProjectId,
    activeThreadId?: ThreadId,
  ) => PreviewPosture | Promise<PreviewPosture>;
  readonly checkoutThreadResolver?: (threadId: ThreadId) =>
    | {
        readonly projectId: ProjectId;
        readonly lifecycle: string;
        readonly executionPolicy: string;
      }
    | undefined
    | Promise<
        | {
            readonly projectId: ProjectId;
            readonly lifecycle: string;
            readonly executionPolicy: string;
          }
        | undefined
      >;
  readonly maxJsonBodySize?: number;
  readonly now?: () => number;
}

export interface PreviewActiveContext {
  readonly mode: ThreadRoute;
  readonly projectId: ProjectId | null;
  readonly activeThreadId?: ThreadId;
}

/**
 * Resolve the authoritative Project and checkout thread from the shell workspace.
 * Uses the active pane's own context (never the window lead's alone) so a
 * split pane holding another Project never pairs the lead Project with the
 * active pane's thread. When a target is supplied, admits any Project visible
 * in the window's active mode via `windowAdmitsProject` and resolves any Code
 * thread only from a visible pane belonging to that same Project.
 */
export function resolvePreviewActiveContext(
  bootstrap: ShellBootstrap,
  target?: Pick<PreviewTarget, "projectId" | "checkoutThreadId"> & Partial<PreviewTarget>,
): PreviewActiveContext {
  const { workspace } = bootstrap;
  const mode = workspace.activeMode;
  const active = activePaneContext(workspace, mode);
  const activePaneThreadId =
    mode === THREAD_ROUTE.checkout
      ? findActiveCheckoutThreadId(
          workspace.layouts[THREAD_ROUTE.checkout],
          workspace.activePaneIds[THREAD_ROUTE.checkout],
        )
      : undefined;
  if (target !== undefined && windowAdmitsProject(workspace, mode, target.projectId)) {
    if (mode !== THREAD_ROUTE.checkout) {
      return { mode, projectId: target.projectId };
    }
    const activeMatchesTarget =
      active.projectId !== null && String(active.projectId) === String(target.projectId);
    let resolvedThreadId: ThreadId | undefined;
    if (target.checkoutThreadId !== undefined) {
      resolvedThreadId = findVisibleCheckoutThreadInProject(workspace, target.projectId, target);
    } else if (activeMatchesTarget && activePaneThreadId !== undefined) {
      resolvedThreadId = activePaneThreadId;
    } else {
      resolvedThreadId = findVisibleCheckoutThreadInProject(workspace, target.projectId);
    }
    return {
      mode,
      projectId: target.projectId,
      ...(resolvedThreadId === undefined ? {} : { activeThreadId: resolvedThreadId }),
    };
  }
  return {
    mode,
    projectId: active.projectId,
    ...(activePaneThreadId === undefined ? {} : { activeThreadId: activePaneThreadId }),
  };
}

function findVisibleCheckoutThreadInProject(
  workspace: ShellBootstrap["workspace"],
  targetProjectId: ProjectId,
  target?: Partial<PreviewTarget>,
): ThreadId | undefined {
  const visit = (layout: WorkspaceLayoutNode): ThreadId | undefined => {
    if (layout.kind === "split") {
      return visit(layout.first) ?? visit(layout.second);
    }
    const surface = layout.surface;
    // Opening a full tab replaces the conversation in this pane. Only that
    // exact preview may stand in for the thread that authorized it.
    if (surface.kind === "preview") {
      return surface.mode === THREAD_ROUTE.checkout &&
        surface.projectId === targetProjectId &&
        surface.checkoutThreadId === target?.checkoutThreadId &&
        surface.targetKind === target?.kind &&
        surface.targetId === target?.targetId &&
        surface.hostId === target?.hostId &&
        surface.opaqueRef === target?.opaqueRef
        ? surface.checkoutThreadId
        : undefined;
    }
    if (
      surface.kind === "browser" ||
      !("threadId" in surface) ||
      surface.mode !== THREAD_ROUTE.checkout
    ) {
      return undefined;
    }
    const paneContext = activePaneContext(
      {
        ...workspace,
        activePaneIds: { ...workspace.activePaneIds, code: layout.paneId },
      },
      THREAD_ROUTE.checkout,
    );
    if (
      paneContext.projectId === null ||
      String(paneContext.projectId) !== String(targetProjectId)
    ) {
      return undefined;
    }
    if (target?.checkoutThreadId !== undefined && surface.threadId !== target.checkoutThreadId) {
      return undefined;
    }
    return surface.threadId;
  };
  return visit(workspace.layouts[THREAD_ROUTE.checkout]);
}

function findActiveCheckoutThreadId(
  layout: WorkspaceLayoutNode,
  activePaneId: ShellBootstrap["workspace"]["activePaneIds"]["code"],
): ThreadId | undefined {
  if (layout.kind === "split") {
    return (
      findActiveCheckoutThreadId(layout.first, activePaneId) ??
      findActiveCheckoutThreadId(layout.second, activePaneId)
    );
  }
  if (layout.paneId !== activePaneId) return undefined;
  const surface = layout.surface;
  if (
    surface.kind !== "browser" &&
    "threadId" in surface &&
    surface.mode === THREAD_ROUTE.checkout
  ) {
    return surface.threadId;
  }
  return undefined;
}

export function createPreviewRouteHandler(dependencies: PreviewRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const jsonLimit = dependencies.maxJsonBodySize ?? JSON_BODY_LIMIT;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/preview/")) return undefined;
    const route = url.pathname.slice("/api/preview/".length);
    if (
      route !== "code-file" &&
      route !== "open" &&
      route !== "refresh" &&
      route !== "chunks" &&
      route !== "cancel" &&
      route !== "handoff" &&
      route !== "text"
    ) {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failureResponse("Preview API requests must use loopback.", 400, null);
    }
    if (origin !== null && !isAllowedRendererOrigin(origin)) {
      return failureResponse("Renderer origin is not allowed.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "POST" || url.search !== "") {
      return failureResponse("Preview request is invalid.", 400, origin);
    }

    let authenticatedWindowId: WindowId;
    let currentWindow: () => boolean;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
      authenticatedWindowId = context.scopeId;
      currentWindow =
        context.principal.kind === "local-window"
          ? retainRouteAdmissionCurrent({
              request,
              context,
              store: dependencies.windowAuthorityStore,
              now,
            })
          : () => !request.signal.aborted && context.abortSignal?.aborted !== true;
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failureResponse("Preview request is unauthorized.", 401, origin);
      }
      return failureResponse("Preview request is invalid.", 400, origin);
    }

    const decoded = await readJson(
      request,
      route === "text" ? Math.max(jsonLimit, 32 * 1024 * 1024) : jsonLimit,
    );
    if (decoded.kind === "too-large") {
      return failureResponse("Preview request body is too large.", 413, origin);
    }
    if (decoded.kind === "invalid") {
      return failureResponse("Preview request body is invalid.", 400, origin);
    }

    try {
      if (route === "code-file") {
        const principal = readPrincipalRouteContext(request)?.principal;
        if (principal !== undefined && principal.kind !== "local-window") {
          return failureResponse("Document previews require a local window.", 403, origin);
        }
        const body = decodePreviewCodeFileRequest(decoded.value);
        const active = await dependencies.activeContextResolver(authenticatedWindowId);
        if (
          active?.mode !== THREAD_ROUTE.checkout ||
          active.projectId !== body.projectId ||
          active.activeThreadId !== body.threadId
        ) {
          return failureResponse("This thread is unavailable.", 403, origin);
        }
        const target = await dependencies.codeFile?.(authenticatedWindowId, body);
        if (!currentWindow())
          return failureResponse("Preview request is unauthorized.", 401, origin);
        if (target === undefined)
          return failureResponse("The document is unavailable.", 404, origin);
        return jsonResponse(decodePreviewTarget(target), 200, origin);
      }
      if (route === "text") {
        const body = decodePreviewTextRequest(decoded.value);
        const boundPrincipal = readPrincipalRouteContext(request)?.principal;
        const current = async () => {
          try {
            const id = authenticateRouteWindowId({
              request,
              store: dependencies.windowAuthorityStore,
              now: now(),
            });
            if (
              id !== authenticatedWindowId ||
              request.signal.aborted ||
              (boundPrincipal !== undefined && !principalActsAsHostPerson(boundPrincipal))
            )
              return undefined;
            const authority = await resolvePersonPreviewAuthority(
              dependencies,
              boundPrincipal,
              id,
              body.target,
            );
            return authority.kind === "ok" ? authority.context : undefined;
          } catch {
            return undefined;
          }
        };
        const authority = await current();
        if (authority === undefined) return jsonResponse({ kind: "unauthorized" }, 200, origin);
        const reply = await dependencies.service.text({
          authority,
          request: body,
          currentWindow,
          current: async () => {
            const latest = await current();
            return latest !== undefined && JSON.stringify(latest) === JSON.stringify(authority);
          },
        });
        return jsonResponse(decodePreviewTextReply(reply), 200, origin);
      }
      const boundPrincipal = readPrincipalRouteContext(request)?.principal;
      if (route === "open") {
        const body = decodePreviewOpenRequest(decoded.value);
        const authority = await resolvePersonPreviewAuthority(
          dependencies,
          boundPrincipal,
          authenticatedWindowId,
          body.target,
        );
        if (authority.kind !== "ok") {
          return jsonResponse(
            decodePreviewOutcome({ kind: "unauthorized", targetId: body.target.targetId }),
            200,
            origin,
          );
        }
        const outcome: PreviewOutcome = await dependencies.service.open({
          authority: authority.context,
          target: body.target,
          ...(body.knownVersion === undefined ? {} : { knownVersion: body.knownVersion }),
        });
        if (!currentWindow())
          return jsonResponse(
            { kind: "unauthorized", targetId: body.target.targetId },
            200,
            origin,
          );
        return jsonResponse(decodePreviewOutcome(outcome), 200, origin);
      }
      if (route === "refresh") {
        const body = decodePreviewRefreshRequest(decoded.value);
        const authority = await resolvePersonPreviewAuthority(
          dependencies,
          boundPrincipal,
          authenticatedWindowId,
          body.target,
        );
        if (authority.kind !== "ok") {
          return jsonResponse(
            decodePreviewOutcome({ kind: "unauthorized", targetId: body.target.targetId }),
            200,
            origin,
          );
        }
        const outcome = await dependencies.service.refresh({
          authority: authority.context,
          target: body.target,
          knownVersion: body.knownVersion,
        });
        if (!currentWindow())
          return jsonResponse(
            { kind: "unauthorized", targetId: body.target.targetId },
            200,
            origin,
          );
        return jsonResponse(decodePreviewOutcome(outcome), 200, origin);
      }
      if (route === "chunks") {
        const body = decodePreviewChunksRequest(decoded.value);
        const authority = await resolvePersonPreviewAuthority(
          dependencies,
          boundPrincipal,
          authenticatedWindowId,
          body.target,
        );
        if (authority.kind !== "ok") {
          return jsonResponse(
            decodePreviewChunksReply({ kind: "unauthorized", targetId: body.target.targetId }),
            200,
            origin,
          );
        }
        const confirmPdfRead = async () => {
          const latest = await resolvePreviewAuthority(
            dependencies,
            authenticatedWindowId,
            body.target,
          );
          return (
            latest.kind === "ok" &&
            currentWindow() &&
            latest.context.mode === authority.context.mode &&
            latest.context.activeThreadId === authority.context.activeThreadId &&
            latest.context.posture === authority.context.posture
          );
        };
        const reply: PreviewChunksReply = await dependencies.service.readChunks({
          authority: authority.context,
          target: body.target,
          sourceVersion: body.sourceVersion,
          afterSequence: body.afterSequence,
          ...(body.maxChunks === undefined ? {} : { maxChunks: body.maxChunks }),
          ...(body.includePdfSource && authority.context.localWindowId !== undefined
            ? { confirmPdfRead }
            : {}),
          signal: request.signal,
        });
        if (!currentWindow())
          return jsonResponse(
            { kind: "unauthorized", targetId: body.target.targetId },
            200,
            origin,
          );
        const response = jsonResponse(decodePreviewChunksReply(reply), 200, origin);
        if (body.includePdfSource) response.headers.set("cache-control", "no-store");
        return response;
      }
      if (route === "cancel") {
        const cancelBody = decodePreviewCancelRequest(decoded.value);
        const authority = await resolvePersonPreviewAuthority(
          dependencies,
          boundPrincipal,
          authenticatedWindowId,
          cancelBody.target,
        );
        if (authority.kind !== "ok") {
          return jsonResponse(
            decodePreviewCancelReply({
              kind: "unauthorized",
              targetId: cancelBody.target.targetId,
            }),
            200,
            origin,
          );
        }
        const reply: PreviewCancelReply = await dependencies.service.cancel({
          authority: authority.context,
          target: cancelBody.target,
        });
        return jsonResponse(decodePreviewCancelReply(reply), 200, origin);
      }
      const body = decodePreviewHandoffRequest(decoded.value);
      const authority = await resolvePreviewAuthority(
        dependencies,
        authenticatedWindowId,
        body.target,
      );
      if (authority.kind !== "ok") {
        return jsonResponse(
          decodePreviewHandoffReply({
            kind: "unauthorized",
            targetId: body.target.targetId,
          }),
          200,
          origin,
        );
      }
      // The transport principal is authoritative: local-window requests are
      // resolved by the window authority store; the authenticated remote
      // gateway binds a remote-device principal. The domain policy fails
      // closed for remote principals before any host side effect.
      const principalKind = readPrincipalRouteContext(request)?.principal.kind ?? "local-window";
      const resolution = await dependencies.service.handoff({
        authority: authority.context,
        principalKind,
        target: body.target,
        kind: body.kind,
        signal: request.signal,
      });
      if (resolution.kind === "resolved" && !currentWindow())
        return jsonResponse({ kind: "unauthorized", targetId: body.target.targetId }, 200, origin);
      const handoffReply: PreviewHandoffReply =
        resolution.kind === "resolved"
          ? decodePreviewHandoffReply({
              kind: "done",
              handoffKind: resolution.handoffKind,
            })
          : resolution.kind === "unauthorized"
            ? decodePreviewHandoffReply({
                kind: "unauthorized",
                targetId: resolution.targetId,
              })
            : resolution.kind === "unavailable"
              ? decodePreviewHandoffReply({
                  kind: "unavailable",
                  target: resolution.target,
                })
              : decodePreviewHandoffReply({
                  kind: "failed",
                  reason: resolution.reason,
                  ...(resolution.message === undefined ? {} : { message: resolution.message }),
                });
      return jsonResponse(handoffReply, 200, origin);
    } catch {
      return failureResponse("Preview request is invalid.", 400, origin);
    }
  };
}

type AuthorityResolution =
  | { readonly kind: "ok"; readonly context: PreviewAuthorityContext }
  | { readonly kind: "unavailable" };

/**
 * Resolve the authoritative active Project/thread/posture context for an
 * authenticated window and a preview target. Shared by the renderer-facing
 * preview routes and the desktop preview-handoff bridge so both enforce the
 * same mode/Project/thread/posture authority before any host resolution.
 */
export async function resolvePreviewAuthority(
  dependencies: PreviewRouteDependencies,
  windowId: WindowId,
  target: PreviewTarget,
): Promise<AuthorityResolution> {
  let activeContext: PreviewActiveContext | undefined;
  try {
    activeContext = await dependencies.activeContextResolver(windowId, target);
  } catch {
    return { kind: "unavailable" };
  }
  if (activeContext?.projectId === null || activeContext?.projectId !== target.projectId) {
    return { kind: "unavailable" };
  }
  const bootstrap = await dependencies.projects.bootstrap(windowId);
  const project = bootstrap.active.find((candidate) => candidate.id === activeContext.projectId);
  if (project === undefined || project.type !== activeContext.mode) return { kind: "unavailable" };
  const posture =
    dependencies.postureResolver === undefined
      ? "approval-gated"
      : await dependencies.postureResolver(
          windowId,
          target.projectId,
          activeContext.activeThreadId,
        );
  return {
    kind: "ok",
    context: {
      mode: project.type,
      projectType: project.type,
      activeProjectId: activeContext.projectId,
      localWindowId: windowId,
      activeHostId: dependencies.hostId,
      ...(activeContext.activeThreadId === undefined
        ? {}
        : { activeThreadId: activeContext.activeThreadId }),
      posture,
    },
  };
}

/**
 * Resolve Preview authority for a local window or a person-paired device. A
 * device the host's own person paired has no desktop shell workspace on this
 * host, so when `resolvePreviewAuthority` finds no workspace matching the
 * target it verifies the target's host, active Project, and bound checkout thread
 * directly. Hub-introduced and restricted devices never use this fallback.
 */
async function resolvePersonPreviewAuthority(
  dependencies: PreviewRouteDependencies,
  principal: ClientPrincipal | undefined,
  scopeId: WindowId,
  target: PreviewTarget,
): Promise<AuthorityResolution> {
  if (principal === undefined || principal.kind === "local-window") {
    return resolvePreviewAuthority(dependencies, scopeId, target);
  }
  if (!principalActsAsHostPerson(principal)) {
    return { kind: "unavailable" };
  }
  if (target.hostId !== dependencies.hostId) return { kind: "unavailable" };
  const bootstrap = await dependencies.projects.bootstrap(scopeId);
  const project = bootstrap.active.find((candidate) => candidate.id === target.projectId);
  if (project === undefined || project.type === THREAD_ROUTE.text) return { kind: "unavailable" };
  if (target.checkoutThreadId !== undefined) {
    if (
      project.type !== THREAD_ROUTE.checkout ||
      dependencies.checkoutThreadResolver === undefined
    ) {
      return { kind: "unavailable" };
    }
    const thread = await dependencies.checkoutThreadResolver(target.checkoutThreadId);
    if (thread === undefined || thread.lifecycle !== "active" || thread.projectId !== project.id) {
      return { kind: "unavailable" };
    }
    const posture: PreviewPosture =
      thread.executionPolicy === "plan"
        ? "plan"
        : thread.executionPolicy === "full-access"
          ? "full"
          : "approval-gated";
    return {
      kind: "ok",
      context: {
        mode: THREAD_ROUTE.checkout,
        projectType: THREAD_ROUTE.checkout,
        activeProjectId: project.id,
        activeHostId: dependencies.hostId,
        activeThreadId: target.checkoutThreadId,
        posture,
      },
    };
  }
  return {
    kind: "ok",
    context: {
      mode: project.type,
      projectType: project.type,
      activeProjectId: project.id,
      activeHostId: dependencies.hostId,
      posture: "approval-gated",
    },
  };
}

async function readJson(
  request: Request,
  maxBytes: number,
): Promise<{ kind: "ok"; value: unknown } | { kind: "invalid" } | { kind: "too-large" }> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared)) return { kind: "invalid" };
    if (BigInt(declared) > BigInt(maxBytes)) return { kind: "too-large" };
  }
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) return { kind: "too-large" };
  try {
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid" };
  }
}

function failureResponse(message: string, status: number, origin: string | null): Response {
  return jsonResponse({ message }, status, origin);
}

function jsonResponse(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "content-type": "application/json" },
  });
}

function corsHeaders(origin: string | null): HeadersInit {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}
