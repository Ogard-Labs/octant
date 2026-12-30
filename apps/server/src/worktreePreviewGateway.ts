import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { WINDOW_CAPABILITY_HEADER } from "./clientPrincipal";
import {
  admitDesktopBroker,
  NATIVE_MAIN_ADMITTED_ROUTES,
  NATIVE_MAIN_AUTHORITY_HEADER,
} from "./desktopBrokerAdmission";
import { dispatchWithWindowLifetime } from "./nativeWindowRequest";
import { readPrincipalRouteContext } from "./principalRouteContext";
import { SHELL_RENDERER_IDENTITY_HEADER } from "./shellRoutes";
import {
  isWorktreeRendererOrigin,
  WindowAuthorityError,
  type WindowAuthorityStore,
} from "./windowAuthorityStore";
import { routeSegmentOf } from "./wiring/routeDispatch";

// Existing product handlers still enforce their own method, window, Project
// and thread rules. New route groups are closed to preview until classified.
const WORKSPACE_SEGMENTS = new Set<string>([
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
  THREAD_PROTOCOL.waitsSegment,
  "active-work",
  "agent-messages",
  "agent-profiles",
  "agent-run-settings",
  "agent-runs",
  "android",
  "apple",
  "artifacts",
  "automation-notifications",
  "automations",
  "blocked-tools",
  "browser",
  "canvas",
  "checkpoints",
  "cloud-documents",
  "code-live-tasks",
  "code-native-sessions",
  "computer-use",
  "context",
  "conversation-inputs",
  "credential-requests",
  "design-systems",
  "extensions",
  "feedback",
  "file-mentions",
  "finished-receipts",
  "fleet-activity",
  "folders",
  "follow-up-suggestions",
  "github",
  "gitlab",
  "goal-loops",
  "goals",
  "image",
  "integrations",
  "issues",
  "linked-threads",
  "machine",
  "mcp-plan-read-only",
  "native-harness",
  "navigator-assistant",
  "octant-instructions",
  "offers",
  "pending-requests",
  "person-memory",
  "plans",
  "playbooks",
  "preview",
  "projects",
  "protected-files",
  "provider-cloud",
  "provider-tooling",
  "provider-usage-limits",
  "reply-detail",
  "review-flows",
  "sandbox-restrictions",
  "scaffolds",
  "search",
  "ship",
  "side-chats",
  "side-tasks",
  "speech",
  "spend-ceilings",
  "terminal-sessions",
  "theme",
  "thread-external-content",
  "thread-folders",
  "thread-list",
  "thread-mentions",
  "thread-message-queue",
  "thread-next-messages",
  "thread-notes",
  "thread-secrets",
  "thread-waits",
  "thread-wakeups",
  "threads",
  "todos",
  "usage",
  "video",
  "work-live-tasks",
  "work-native-sessions",
  "workflows",
  "workspace-presets",
  "zen",
]);

function permits(path: string, method: string): boolean {
  if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(method)) return false;
  switch (path) {
    case "/health":
    case "/api/hosts":
    case "/api/host/resources":
    case "/api/server-projects":
    case "/api/agent-grants/threads":
    case "/api/host-control/thread-retention":
    case "/api/providers/bootstrap":
      return method === "GET";
    case "/api/shell/bootstrap":
      return method === "GET" || method === "POST";
    case "/api/shell/commands":
    case "/api/providers/commands":
    case "/api/providers/oauth":
    case "/api/providers/thread-native-setup":
    case "/api/providers/discovery/scan":
    case "/api/providers/discovery/connect":
    case "/api/providers/discovery/locate-binary":
    case "/api/providers/discovery/use-scanned-binary":
      return method === "POST";
    default:
      return (
        WORKSPACE_SEGMENTS.has(routeSegmentOf(path)) ||
        (method === "POST" && /^\/api\/providers\/[^/]+\/probe$/.test(path))
      );
  }
}

function refused(): Response {
  return Response.json(
    { category: "unauthorized", message: "Renderer request is not allowed." },
    { status: 403, headers: { vary: "Origin" } },
  );
}

function withCors(response: Response, origin: string): Response {
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", origin);
  if (!headers.get("vary")?.toLowerCase().split(/,\s*/).includes("origin"))
    headers.append("vary", "Origin");
  headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

type LoopbackHandler = (request: Request) => Promise<Response>;

// OPTIONS has no renderer tokens. Check the live origin and consult the
// destination handler's actual CORS contract before granting a preflight.
async function preflight(
  request: Request,
  origin: string,
  url: URL,
  store: WindowAuthorityStore,
  dispatch: LoopbackHandler,
): Promise<Response> {
  const method = request.headers.get("access-control-request-method") ?? "";
  if (
    request.headers.has(WINDOW_CAPABILITY_HEADER) ||
    request.headers.has(SHELL_RENDERER_IDENTITY_HEADER) ||
    !permits(url.pathname, method) ||
    !store.hasWorktreeOrigin(origin, Date.now())
  )
    return refused();
  const response =
    url.pathname === "/health" || url.pathname === "/api/hosts"
      ? new Response(null, { status: 204, headers: { "access-control-allow-methods": "GET" } })
      : await dispatch(
          new Request(url, {
            method: "OPTIONS",
            headers: { origin: url.origin },
            signal: request.signal,
          }),
        );
  if (
    response.status !== 204 ||
    !store.hasWorktreeOrigin(origin, Date.now()) ||
    !response.headers.get("access-control-allow-methods")?.split(/,\s*/).includes(method)
  )
    return refused();
  const allowed = new Set(
    (response.headers.get("access-control-allow-headers") ?? "").toLowerCase().split(/,\s*/),
  );
  allowed.add(WINDOW_CAPABILITY_HEADER);
  allowed.add(SHELL_RENDERER_IDENTITY_HEADER);
  const requested = request.headers.get("access-control-request-headers");
  const names =
    requested === null
      ? []
      : requested
          .toLowerCase()
          .split(",")
          .map((name) => name.trim());
  if (names.some((name) => !name || !allowed.has(name))) return refused();
  const headers = new Headers({
    "access-control-allow-methods": method,
    "access-control-allow-headers": names.join(", "),
    "access-control-max-age": "0",
    vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
  });
  if (request.headers.get("access-control-request-private-network") === "true") {
    headers.set("access-control-allow-private-network", "true");
    headers.append("vary", "Access-Control-Request-Private-Network");
  }
  return withCors(new Response(null, { status: 204, headers }), origin);
}

/**
 * Only the local listener can translate this exact, registered worktree
 * origin into the listener's own HTTP origin. Do not add it to global CORS
 * predicates, where a browser or paired request could use it without proof.
 */
export function createWorktreePreviewGateway(
  store: WindowAuthorityStore,
  desktopBridgeSecret: string | undefined,
): (dispatch: LoopbackHandler) => LoopbackHandler {
  return (dispatch) => async (request) => {
    const { headers } = request;
    const origin = headers.get("origin");
    const capability = headers.get(WINDOW_CAPABILITY_HEADER) ?? "";
    const now = Date.now();
    let renderer;
    try {
      renderer = store.rendererRequest(capability, now);
    } catch (error) {
      if (error instanceof WindowAuthorityError) return refused();
      throw error;
    }
    if (!renderer?.previewProfile && (origin === null || !/^octant-worktree:/i.test(origin))) {
      if (!renderer) return dispatch(request);
      return (await dispatchWithWindowLifetime(request, renderer.signal, dispatch)) ?? refused();
    }
    const url = new URL(request.url);
    if (
      readPrincipalRouteContext(request) !== undefined ||
      url.protocol !== "http:" ||
      url.hostname !== "127.0.0.1" ||
      headers.has("upgrade") ||
      headers.has("sec-websocket-key") ||
      headers.has("authorization") ||
      headers.has(NATIVE_MAIN_AUTHORITY_HEADER)
    )
      return refused();
    // Only native main can present the bridge secret. Keep its existing sealed
    // workspace brokers usable without handing that secret to the renderer.
    if (
      origin === null &&
      renderer !== undefined &&
      request.method === "POST" &&
      !url.search &&
      (NATIVE_MAIN_ADMITTED_ROUTES.includes(url.pathname) ||
        url.pathname === "/api/desktop/terminal-path-target") &&
      admitDesktopBroker({ request, desktopBridgeSecret, now }).status === "admitted"
    ) {
      return (await dispatchWithWindowLifetime(request, renderer.signal, dispatch)) ?? refused();
    }
    if (!isWorktreeRendererOrigin(origin) || headers.has("x-octant-desktop-secret"))
      return refused();
    if (request.method === "OPTIONS") return preflight(request, origin, url, store, dispatch);
    if (renderer?.expectedOrigin !== origin || !permits(url.pathname, request.method))
      return refused();
    try {
      store.authenticateRenderer(
        capability,
        headers.get(SHELL_RENDERER_IDENTITY_HEADER) ?? "",
        now,
      );
    } catch (error) {
      if (error instanceof WindowAuthorityError) return refused();
      throw error;
    }
    const localHeaders = new Headers(headers);
    localHeaders.set("origin", url.origin);
    const local = new Request(request, { headers: localHeaders });
    const response = await dispatchWithWindowLifetime(local, renderer.signal, dispatch);
    if (!response || renderer.signal.aborted) return refused();
    return withCors(response, origin);
  };
}
