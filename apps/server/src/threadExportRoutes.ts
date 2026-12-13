import {
  decodeThreadExportOutcome,
  decodeThreadVideoArchiveOffer,
  THREAD_EXPORT_PATH,
  THREAD_VIDEO_ARCHIVE_PATH,
  THREAD_VIDEO_ARCHIVE_QUERY,
  type ThreadExportOutcome,
} from "@octant/contracts/thread-export";
import {
  decodeThreadHandOffOutcome,
  type ThreadHandOffOutcome,
} from "@octant/contracts/thread-hand-off";
import {
  decodeThreadToolCallRecordsResult,
  type ThreadToolCallRecordsResult,
} from "@octant/contracts";
import { decodeCanvasCreateResult, type CanvasCreateResult } from "@octant/contracts/canvas-cards";
import { eventActorForPrincipal } from "./principalEventActor";
import type { EventActor, WindowId } from "@octant/contracts";
import type { ThreadExportActorKind } from "@octant/domain";
import { principalActsAsHostPerson, type ClientPrincipal } from "./clientPrincipal";
import { authenticateRouteWindowId, readPrincipalRouteContext } from "./principalRouteContext";
import { isLoopbackHostname } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";
import type { ThreadExportService } from "./threadExportService";
import { createThreadVideoArchives } from "./threadVideoArchive";
import type { ThreadHandOffService } from "./threadHandOffService";

const METHODS = "POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const BODY_LIMIT = 8_192;

/**
 * The HTTP entries for the authenticated thread export and hand-off commands.
 *
 * Loopback and an allow-listed renderer origin, then a principal the
 * transport already proved — a local window capability, or a paired device
 * the gateway bound. The service re-checks that the caller may Open the
 * named thread before it cuts the bundle; hand-off starts from that same cut.
 */

export interface ThreadExportRouteDependencies {
  readonly service: Pick<ThreadExportService, "exportThread" | "readToolCallRecords">;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
  readonly snapshot?: (
    windowId: WindowId,
    body: unknown,
    actor: EventActor,
  ) => Promise<CanvasCreateResult>;
  readonly videoJobs?: Parameters<typeof createThreadVideoArchives>[0]["jobs"];
}

export interface ThreadHandOffRouteDependencies {
  readonly service: ThreadHandOffService;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

export function createThreadExportRouteHandler(dependencies: ThreadExportRouteDependencies) {
  const shared = {
    windowAuthorityStore: dependencies.windowAuthorityStore,
    ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
  };
  const snapshot = createThreadCommandRouteHandler<CanvasCreateResult>({
    ...shared,
    label: "Thread snapshot",
    path: "/api/threads/share-snapshot",
    execute: async (windowId, actorKind, body, principal) => {
      if (actorKind !== "local-window")
        return {
          kind: "denied",
          denialCode: "unauthorized",
          message: "Only the host's person may prepare a public link.",
        };
      if (!dependencies.snapshot)
        return {
          kind: "denied",
          denialCode: "unavailable",
          message: "Thread snapshots are unavailable.",
        };
      return dependencies.snapshot(windowId, body, eventActorForPrincipal(principal));
    },
    status: (outcome) =>
      outcome.kind === "denied" && outcome.denialCode === "unauthorized" ? 401 : 200,
    encode: decodeCanvasCreateResult,
  });
  const exportThread = createThreadCommandRouteHandler({
    ...shared,
    label: "Thread export",
    path: THREAD_EXPORT_PATH,
    execute: (windowId, actorKind, body) =>
      dependencies.service.exportThread(windowId, actorKind, body),
    status: (outcome: ThreadExportOutcome) =>
      outcome.kind === "exported" ? 200 : outcome.reason === "unauthorized" ? 401 : 404,
    encode: decodeThreadExportOutcome,
  });
  const archives =
    dependencies.videoJobs === undefined
      ? undefined
      : createThreadVideoArchives({
          exportService: dependencies.service,
          jobs: dependencies.videoJobs,
          windows: dependencies.windowAuthorityStore,
          now: dependencies.now ?? Date.now,
        });
  const prepareArchive =
    archives === undefined
      ? undefined
      : createThreadCommandRouteHandler({
          ...shared,
          label: "Thread video archive",
          path: THREAD_EXPORT_PATH,
          localWindowOnly: true,
          execute: (windowId, _actorKind, body) => archives.offer(windowId, body),
          status: (outcome) =>
            outcome.kind !== "refused" ? 200 : outcome.reason === "unauthorized" ? 401 : 404,
          encode: decodeThreadVideoArchiveOffer,
        });
  // The same service and the same check that the caller may read the thread,
  // so one turn's tool-call records are served beside the export.
  const toolCallRecords = createThreadCommandRouteHandler({
    ...shared,
    label: "Tool-call records",
    path: "/api/threads/tool-call-records",
    execute: (windowId, actorKind, body) =>
      dependencies.service.readToolCallRecords(windowId, actorKind, body),
    status: (outcome: ThreadToolCallRecordsResult) =>
      outcome.kind === "records" ? 200 : outcome.reason === "unauthorized" ? 401 : 404,
    encode: decodeThreadToolCallRecordsResult,
  });
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (archives !== undefined && url.pathname === THREAD_VIDEO_ARCHIVE_PATH) {
      if (request.method !== "GET")
        return failureResponse("Thread archive download requires GET.", 405, null);
      const origin = request.headers.get("origin");
      const bound = readPrincipalRouteContext(request);
      if (
        !isLoopbackHostname(url.hostname) ||
        (origin !== null && !isAllowedOrigin(origin)) ||
        (bound !== undefined && bound.principal.kind !== "local-window")
      ) {
        return failureResponse("The thread archive is unavailable.", 404, null);
      }
      return (
        (await archives.take(url.searchParams.get("ticket") ?? "")) ??
        failureResponse("The thread archive is unavailable or has expired.", 404, origin)
      );
    }
    if (
      prepareArchive !== undefined &&
      url.pathname === THREAD_EXPORT_PATH &&
      url.searchParams.get(THREAD_VIDEO_ARCHIVE_QUERY) === "1"
    ) {
      return prepareArchive(request);
    }
    return (
      (await snapshot(request)) ?? (await exportThread(request)) ?? (await toolCallRecords(request))
    );
  };
}

export function createThreadHandOffRouteHandler(dependencies: ThreadHandOffRouteDependencies) {
  return createThreadCommandRouteHandler({
    label: "Thread hand-off",
    path: "/api/threads/hand-off",
    windowAuthorityStore: dependencies.windowAuthorityStore,
    ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
    execute: (windowId, actorKind, body) => dependencies.service.handOff(windowId, actorKind, body),
    // A refusal the person can act on is an ordinary answer, not an HTTP failure.
    status: (outcome: ThreadHandOffOutcome) =>
      outcome.kind === "handed-off"
        ? 200
        : outcome.reason === "unauthorized"
          ? 401
          : outcome.reason === "not-found"
            ? 404
            : 200,
    encode: decodeThreadHandOffOutcome,
  });
}

function createThreadCommandRouteHandler<Outcome>(options: {
  /** Names the command in refusals, so one handler does not answer for the other. */
  readonly label: string;
  readonly path: string;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
  readonly localWindowOnly?: boolean;
  readonly execute: (
    windowId: ReturnType<typeof authenticateRouteWindowId>,
    actorKind: ThreadExportActorKind,
    body: unknown,
    principal: ClientPrincipal | undefined,
  ) => Promise<Outcome>;
  readonly status: (outcome: Outcome) => number;
  readonly encode: (outcome: Outcome) => unknown;
}) {
  const now = options.now ?? Date.now;
  const dependencies = { windowAuthorityStore: options.windowAuthorityStore };
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== options.path) return undefined;

    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failureResponse(`${options.label} requests must use loopback.`, 400, null);
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failureResponse("Renderer origin is not allowed.", 400, origin);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "POST") {
      return failureResponse(`${options.label} requires POST.`, 405, origin);
    }

    let windowId;
    let actorKind: ThreadExportActorKind = "local-window";
    try {
      const bound = readPrincipalRouteContext(request);
      if (bound === undefined) {
        windowId = authenticateRouteWindowId({
          request,
          store: dependencies.windowAuthorityStore,
          now: now(),
        });
      } else {
        if (options.localWindowOnly === true && bound.principal.kind !== "local-window") {
          return failureResponse(`${options.label} is unauthorized.`, 401, origin);
        }
        windowId = bound.scopeId;
        actorKind = principalActsAsHostPerson(bound.principal) ? "local-window" : "remote-device";
      }
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failureResponse(`${options.label} is unauthorized.`, 401, origin);
      }
      return failureResponse(`${options.label} request is invalid.`, 400, origin);
    }

    const decoded = await readJson(request, BODY_LIMIT);
    if (decoded.kind === "too-large") {
      return failureResponse("Request body is too large.", 413, origin);
    }
    if (decoded.kind === "invalid") {
      return failureResponse("Request body must be valid JSON.", 400, origin);
    }

    const outcome = await options.execute(
      windowId,
      actorKind,
      decoded.value,
      readPrincipalRouteContext(request)?.principal,
    );
    return jsonResponse(options.encode(outcome), options.status(outcome), origin);
  };
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "access-control-allow-origin": origin ?? "",
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
  };
}

function jsonResponse(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function failureResponse(message: string, status: number, origin: string | null): Response {
  return jsonResponse({ error: message }, status, origin);
}

type ReadJsonResult =
  | { readonly kind: "ok"; readonly value: unknown }
  | { readonly kind: "too-large" }
  | { readonly kind: "invalid" };

async function readJson(request: Request, limit: number): Promise<ReadJsonResult> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > limit) {
    return { kind: "too-large" };
  }
  try {
    const text = await request.text();
    if (text.length > limit) return { kind: "too-large" };
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid" };
  }
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) ||
      parsed.protocol === "app:"
    );
  } catch {
    return false;
  }
}
