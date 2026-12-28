import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeDesktopFrameRequest,
  decodeDesktopPaneAnswer,
  decodeDesktopPaneRequest,
  decodeEventActor,
  decodeProjectId,
  decodeDesktopLeaseId,
  type DesktopLeaseId,
  type DesktopLeaseMode,
  type HostDisplayScope,
  type HostDisplayRequest,
  type HostDisplayAnswer,
  type DesktopPaneAnswer,
  type DesktopPaneRequest,
  type EventActor,
  type ProjectId,
} from "@octant/contracts";
import type { DesktopRecipeKeyView } from "./computerUse/desktopRecipeKeys";
import { principalActsAsHostPerson, type ClientPrincipal } from "./clientPrincipal";
import { leasableProvidersOf } from "./computerUse/computerUseDestination";
import type { DesktopLeaseCaller, DesktopLeaseService } from "./computerUse/desktopLeaseService";
import type { DesktopPreviewRequest, DesktopPreviewAnswer } from "@octant/contracts";
import { eventActorForPrincipal } from "./principalEventActor";
import { authenticateRoutePrincipal, retainRouteAdmissionCurrent } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

/** Typed text is at most 4 KiB; everything else in a request is ids. */
const BODY_LIMIT = 16 * 1024;
const PANE_PATH = "/api/code/desktops";
const FRAME_PATH = "/api/code/desktops/frame";

export interface DesktopPaneRouteDependencies {
  readonly hostDisplay?: (
    scope: HostDisplayScope,
    request: HostDisplayRequest,
    signal: AbortSignal,
  ) => Promise<HostDisplayAnswer>;
  readonly mayUseHostDisplay?: (threadId: string, mode?: DesktopLeaseMode) => boolean;
  readonly previews?: (
    caller: DesktopLeaseCaller & {
      readonly leaseId: DesktopLeaseId;
      readonly personPairedDevice?: boolean;
    },
    request: DesktopPreviewRequest,
  ) => Promise<DesktopPreviewAnswer>;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly service: Pick<
    DesktopLeaseService,
    | "overview"
    | "acquire"
    | "release"
    | "retryRelease"
    | "extend"
    | "openView"
    | "closeView"
    | "frame"
    | "input"
    | "destination"
    | "recipeMachines"
    | "spend"
    | "setSpendCap"
    | "leaseSettings"
    | "setLeaseSettings"
  >;
  /**
   * What a checkout Project's recipe editor says about its key. Absent on a host
   * that wires no desktop keys, which then answers that none is named.
   */
  readonly recipeKey?: (projectId: ProjectId) => Promise<DesktopRecipeKeyView>;
  /** The actor id the journal gives a person at a local window. */
  readonly localActorId: string;
  readonly now?: () => number;
}

/**
 * A person's Desktop tab for a checkout thread's disposable desktops
 * (docs/design/disposable-desktops.md). A local window and a paired device
 * both reach it; the person is the authenticated principal that sent the
 * request, never a field in it, and the lease service checks that window or
 * device against the thread on every request, each frame included. Frames
 * answer as the image itself and are never stored.
 */
export function createDesktopPaneRouteHandler(dependencies: DesktopPaneRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== PANE_PATH && url.pathname !== FRAME_PATH) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return failure("Desktop requests must use an allowed loopback origin.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (
      request.method !== "POST" ||
      url.search !== "" ||
      request.headers.get("content-type")?.toLowerCase() !== "application/json"
    ) {
      return failure("Desktop request is invalid.", 400, origin);
    }
    let body: unknown;
    try {
      const text = await request.text();
      if (Buffer.byteLength(text, "utf8") > BODY_LIMIT) {
        return failure("Desktop request body is too large.", 413, origin);
      }
      body = JSON.parse(text);
    } catch {
      return failure("Desktop request is invalid.", 400, origin);
    }
    let principal: ClientPrincipal;
    let scopeId: string;
    let current: () => boolean;
    let lifetime: AbortSignal;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
        body,
      });
      principal = context.principal;
      current = retainRouteAdmissionCurrent({
        request,
        context,
        store: dependencies.windowAuthorityStore,
        now,
      });
      lifetime = context.abortSignal
        ? AbortSignal.any([request.signal, context.abortSignal])
        : request.signal;
      scopeId = String(context.scopeId);
    } catch (error) {
      return failure(
        "Desktop request is unauthorized.",
        error instanceof WindowAuthorityError && error.category !== "invalid" ? 401 : 400,
        origin,
      );
    }
    const actor = personOf(principal, dependencies.localActorId);
    try {
      if (url.pathname === FRAME_PATH) {
        const frameRequest = decodeDesktopFrameRequest(body);
        const answered = await dependencies.service.frame({
          ...callerFor(
            frameRequest.threadId,
            frameRequest.mode ?? THREAD_ROUTE.checkout,
            actor,
            scopeId,
          ),
          leaseId: frameRequest.leaseId,
          viewId: frameRequest.viewId,
        });
        if (answered.status !== "frame") return encoded(answered, origin);
        return new Response(answered.frame.bytes.slice(), {
          status: 200,
          headers: {
            ...corsHeaders(origin),
            "content-type": answered.frame.mediaType,
            "x-content-type-options": "nosniff",
          },
        });
      }
      const paneRequest = decodeDesktopPaneRequest(body);
      // Whether a recipe has its key says nothing of the key itself, so any
      // window or device that sees the Project's recipe may ask.
      if (paneRequest.kind === "recipe-key") {
        const view = (await dependencies.recipeKey?.(decodeProjectId(paneRequest.projectId))) ?? {
          key: "none" as const,
          store: "unavailable" as const,
        };
        return encoded({ status: "recipe-key", ...view }, origin);
      }
      const personPaired =
        principal.kind === "remote-device" && principalActsAsHostPerson(principal);
      switch (paneRequest.kind) {
        case "host-display": {
          const mode = paneRequest.mode ?? THREAD_ROUTE.checkout;
          if (
            !personPaired ||
            dependencies.hostDisplay === undefined ||
            dependencies.mayUseHostDisplay?.(paneRequest.threadId, mode) !== true
          )
            return encoded({ status: "refused", reason: "not-permitted" }, origin);
          const access = await dependencies.service.overview(
            callerFor(paneRequest.threadId, mode, actor, scopeId),
          );
          if (access.status !== "overview") return encoded(access, origin);
          if (
            principal.kind !== "remote-device" ||
            !current() ||
            !dependencies.mayUseHostDisplay(paneRequest.threadId, mode)
          )
            return encoded({ status: "refused", reason: "not-permitted" }, origin);
          const result = await dependencies.hostDisplay(
            {
              deviceId: principal.deviceId,
              sessionId: principal.sessionId,
              generation: principal.credentialGeneration,
            },
            paneRequest,
            lifetime,
          );
          return encoded(
            current() && dependencies.mayUseHostDisplay(paneRequest.threadId, mode)
              ? result
              : { status: "refused", reason: "not-permitted" },
            origin,
          );
        }
        case "overview": {
          const mode = paneRequest.mode ?? THREAD_ROUTE.checkout;
          const result = await dependencies.service.overview(
            callerFor(paneRequest.threadId, mode, actor, scopeId),
          );
          return encoded(
            result.status === "overview" &&
              personPaired &&
              dependencies.hostDisplay !== undefined &&
              current() &&
              dependencies.mayUseHostDisplay?.(paneRequest.threadId, mode) === true
              ? { ...result, hostDisplay: true }
              : result,
            origin,
          );
        }
        case "preview-read":
        case "preview-review":
        case "preview-grant":
        case "preview-revoke":
          return encoded(
            (actor.kind !== "local-user" && !personPaired) || dependencies.previews === undefined
              ? { status: "preview-refused", reason: "not-permitted" }
              : await dependencies.previews(
                  {
                    ...callerFor(
                      paneRequest.threadId,
                      paneRequest.mode ?? THREAD_ROUTE.checkout,
                      actor,
                      scopeId,
                    ),
                    leaseId: decodeDesktopLeaseId(paneRequest.leaseId),
                    ...(personPaired ? { personPairedDevice: true } : {}),
                  },
                  paneRequest,
                ),
            origin,
          );
        default:
          return encoded(
            await answer(dependencies.service, paneRequest, actor, scopeId, personPaired),
            origin,
          );
      }
    } catch {
      return failure("Desktop request is invalid.", 400, origin);
    }
  };
}

async function answer(
  service: DesktopPaneRouteDependencies["service"],
  request: Exclude<
    DesktopPaneRequest,
    | { readonly kind: "recipe-key" }
    | DesktopPreviewRequest
    | HostDisplayRequest
    | { readonly kind: "overview" }
  >,
  actor: EventActor,
  scopeId: string,
  personPairedDevice: boolean,
): Promise<DesktopPaneAnswer> {
  // The recipe editor asks which providers a recipe may name: the ones this
  // host offers for leasing now, the same list destination reporting uses.
  // It names no thread, and reading it changes nothing.
  if (request.kind === "recipe-providers") {
    return { status: "recipe-providers", providers: leasableProvidersOf(service.destination()) };
  }
  // The person's machines for a placement that chooses one. The host's own
  // person reads them, at a local window or on a device they paired.
  if (request.kind === "recipe-machines") {
    return service.recipeMachines({
      actor,
      personPairedDevice,
      providerId: request.providerId,
      placementId: request.placementId,
    });
  }
  // The monthly cap for billed desktops is host-wide money. The host's own
  // person reads and changes it, at a local window or on a device they paired;
  // a hub-introduced or restricted device is refused by the service.
  if (request.kind === "spend") return service.spend({ actor, personPairedDevice });
  if (request.kind === "set-spend-cap") {
    return service.setSpendCap({
      actor,
      personPairedDevice,
      monthlyCapUsdCents: request.monthlyCapUsdCents,
    });
  }
  // The lease settings are host-wide too, and one of them decides whether a
  // billed desktop asks. The host's own person answers and changes them, at a
  // local window or on a device they paired (maintainer decision,
  // 2026-11-13); a device the hub introduced is refused by the service.
  if (request.kind === "lease-settings")
    return service.leaseSettings({ actor, personPairedDevice });
  if (request.kind === "set-lease-settings") {
    return service.setLeaseSettings({
      actor,
      personPairedDevice,
      change: {
        confirmBilledDesktops: request.confirmBilledDesktops,
        leasesPerThread: request.leasesPerThread,
        hostLocalLeasesPerHost: request.hostLocalLeasesPerHost,
      },
    });
  }
  const caller = callerFor(request.threadId, request.mode ?? THREAD_ROUTE.checkout, actor, scopeId);
  switch (request.kind) {
    case "acquire":
      return service.acquire({
        ...caller,
        ...(request.confirmedProvider === undefined
          ? {}
          : { confirmedProvider: request.confirmedProvider }),
        ...(request.confirmedPlacement === undefined
          ? {}
          : { confirmedPlacement: request.confirmedPlacement }),
        ...(request.confirmedMachine === undefined
          ? {}
          : { confirmedMachine: request.confirmedMachine }),
        ...(request.confirmedEstimateUsdCents === undefined
          ? {}
          : { confirmedEstimateUsdCents: request.confirmedEstimateUsdCents }),
      });
    case "release":
      return service.release({ ...caller, leaseId: request.leaseId });
    case "retry-release":
      return service.retryRelease({ leaseId: request.leaseId, actor });
    case "extend":
      return service.extend({ ...caller, leaseId: request.leaseId, byMinutes: request.byMinutes });
    case "open-view":
      return service.openView({ ...caller, leaseId: request.leaseId });
    case "close-view":
      return service.closeView({ ...caller, leaseId: request.leaseId, viewId: request.viewId });
    case "input":
      return service.input({
        ...caller,
        leaseId: request.leaseId,
        viewId: request.viewId,
        event: request.event,
      });
  }
}

/** The Desktop tab belongs to either a checkout or folder thread. */
function callerFor(
  threadId: string,
  mode: DesktopLeaseMode,
  actor: EventActor,
  scopeId: string,
): DesktopLeaseCaller {
  return { owner: { mode, threadId }, actor, scopeId };
}

/**
 * A local window is the person at this machine; a paired device is that
 * device's person. Neither is ever an agent, so nothing a person does in the
 * tab is asked or attributed to one.
 */
function personOf(principal: ClientPrincipal, localActorId: string): EventActor {
  return principal.kind === "remote-device"
    ? eventActorForPrincipal(principal)
    : decodeEventActor({ kind: "local-user", actorId: localActorId });
}

function encoded(body: DesktopPaneAnswer, origin: string | null): Response {
  return Response.json(decodeDesktopPaneAnswer(body), {
    status: 200,
    headers: corsHeaders(origin),
  });
}

function failure(message: string, status: number, origin: string | null): Response {
  return Response.json({ message }, { status, headers: corsHeaders(origin) });
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    vary: "Origin",
    "cache-control": "no-store",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-octant-window-capability",
    ...(origin === null || !isAllowedRendererOrigin(origin)
      ? {}
      : { "access-control-allow-origin": origin }),
  };
}
