import type { Session, WebContents } from "electron";
import { DESKTOP_FLAVOR_IDENTITIES } from "@octant/host-runtime/desktop-identity";
import { decorateTrustedRendererHeaders } from "./desktopWindowBootstrap";
import { isWorktreeOrigin, isWorktreePage, WORKTREE_SCHEME } from "./worktreeFrontendPolicy";
import type { WorktreeSnapshot } from "./worktreeSnapshot";

interface WorktreeSessionPolicy {
  readonly origin: string;
  readonly host: string;
  readonly partition: string;
  readonly csp: string;
}

export function worktreeSessionPolicy(origin: string, serverUrl: string): WorktreeSessionPolicy {
  const host = "http://127.0.0.1:" + DESKTOP_FLAVOR_IDENTITIES.nightly.testHost.serverPort;
  if (!isWorktreeOrigin(origin) || (serverUrl !== host && serverUrl !== host + "/")) {
    throw new Error("Worktree previews require Nightly's own local host.");
  }
  return {
    origin,
    host,
    partition: "octant-worktree-preview-" + origin.slice((WORKTREE_SCHEME + "://").length),
    csp: [
      "default-src 'self'",
      "base-uri 'none'",
      "object-src 'none'",
      "form-action 'none'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "media-src 'self' blob: " + host,
      "connect-src 'self' " + host,
      "worker-src 'self' blob:",
      "frame-src 'self' " + host + "/api/canvas/design-page",
    ].join("; "),
  };
}

function assetUrl(policy: WorktreeSessionPolicy, value: string): URL | undefined {
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol + "//" + url.host !== policy.origin ||
    url.username ||
    url.password ||
    url.pathname.includes("%") ||
    url.pathname === "/index.html"
  )
    return undefined;
  return url;
}

export function worktreeAssetResponse(
  policy: WorktreeSessionPolicy,
  snapshot: WorktreeSnapshot,
  request: Pick<Request, "url" | "method">,
): Response {
  const url = assetUrl(policy, request.url);
  const path = url?.pathname.slice(1);
  const asset = path === undefined ? undefined : snapshot.asset(path || "index.html");
  if (!asset || (request.method !== "GET" && request.method !== "HEAD")) {
    return new Response(null, { status: 404 });
  }
  return new Response(request.method === "HEAD" ? null : asset.bytes, {
    headers: {
      "content-type": asset.contentType,
      "content-security-policy": policy.csp,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "permissions-policy": "fullscreen=(), camera=(), microphone=(), display-capture=()",
    },
  });
}

interface Credentials {
  readonly capability: string;
  readonly rendererIdentity: string;
}

function cleanHeaders(
  request: Pick<Electron.OnBeforeSendHeadersListenerDetails, "url" | "requestHeaders">,
) {
  const headers = decorateTrustedRendererHeaders({
    requestUrl: request.url,
    requestHeaders: request.requestHeaders,
  });
  for (const name of Object.keys(headers)) {
    if (
      ["x-octant-window-capability", "x-octant-desktop-secret", "authorization", "cookie"].includes(
        name.toLowerCase(),
      )
    )
      delete headers[name];
  }
  return headers;
}

/** No bearer proof on preflight. Chromium supplies Origin itself on CORS
 * requests. A same-page media request can omit it, but must still identify
 * the same initiating origin and top frame before we set it. */
export function worktreeHostHeaders(
  policy: WorktreeSessionPolicy,
  request: Pick<
    Electron.OnBeforeSendHeadersListenerDetails,
    "url" | "method" | "initiatorOrigin" | "requestHeaders"
  >,
  credentials: Credentials | undefined,
): Record<string, string> | undefined {
  const url = URL.parse(request.url);
  if (
    !url ||
    url.origin !== policy.host ||
    url.username ||
    url.password ||
    (!url.pathname.startsWith("/api/") && url.pathname !== "/health")
  )
    return undefined;
  const headers = cleanHeaders(request);
  const origin = Object.entries(headers).find(([name]) => name.toLowerCase() === "origin")?.[1];
  if (origin !== undefined && origin !== policy.origin) return undefined;
  if (request.method === "OPTIONS") return origin === policy.origin ? headers : undefined;
  if (!credentials || request.initiatorOrigin !== policy.origin) return undefined;
  if (origin === undefined) headers["Origin"] = policy.origin;
  headers["x-octant-window-capability"] = credentials.capability;
  headers["x-octant-renderer-identity"] = credentials.rendererIdentity;
  return headers;
}

interface Owner extends Credentials {
  readonly contents: WebContents;
}

function loopbackPermission(permission: string) {
  return permission === "loopback-network" || permission === "local-network-access";
}

// Each call owns a fresh, non-persistent partition. Electron keeps just the
// last listener per webRequest event, so compose the fences here. No request
// can have an owner before the host commits the replacement or after retirement.
export function installWorktreeSession(
  partition: Session,
  policy: WorktreeSessionPolicy,
  snapshot: WorktreeSnapshot,
  owner: () => Owner | undefined,
): () => void {
  if (partition.isPersistent()) throw new Error("A worktree needs a temporary session.");
  let retired = false;
  let entryRequested = false;
  partition.protocol.handle(WORKTREE_SCHEME, (request) => {
    if (retired || !owner()) return new Response(null, { status: 403 });
    if (isWorktreePage(policy.origin, request.url)) {
      if (entryRequested) return new Response(null, { status: 403 });
      entryRequested = true;
    }
    return worktreeAssetResponse(policy, snapshot, request);
  });
  partition.webRequest.onBeforeRequest((details, reply) => {
    const current = owner();
    const url = URL.parse(details.url);
    const asset = assetUrl(policy, details.url);
    const allowed =
      !retired &&
      current !== undefined &&
      (details.webContentsId === undefined || details.webContentsId === current.contents.id) &&
      (details.resourceType === "mainFrame"
        ? isWorktreePage(policy.origin, details.url) && !entryRequested
        : asset !== undefined ||
          (url?.origin === policy.host &&
            (url.pathname.startsWith("/api/") || url.pathname === "/health")) ||
          url?.protocol === "blob:" ||
          url?.protocol === "data:");
    reply({ cancel: !allowed });
  });
  partition.webRequest.onBeforeSendHeaders((details, reply) => {
    const current = owner();
    if (retired || !current) return reply({ cancel: true });
    if (assetUrl(policy, details.url)) return reply({ requestHeaders: cleanHeaders(details) });
    const url = URL.parse(details.url);
    // Canvas's sandbox uses short-lived tickets with no window authority.
    if (
      url?.origin === policy.host &&
      ((details.resourceType === "subFrame" && url.pathname === "/api/canvas/design-page") ||
        (details.initiatorOrigin === "null" && url.pathname.startsWith("/api/canvas/network/")))
    ) {
      return reply({ requestHeaders: cleanHeaders(details) });
    }
    const frame = details.frame;
    const top =
      current.contents.id === details.webContentsId &&
      frame != null &&
      frame === current.contents.mainFrame &&
      isWorktreePage(policy.origin, frame.url);
    const requestHeaders = worktreeHostHeaders(policy, details, top ? current : undefined);
    reply(requestHeaders ? { requestHeaders } : { cancel: true });
  });
  partition.setPermissionCheckHandler(
    (contents, permission, origin) =>
      !retired &&
      loopbackPermission(permission) &&
      contents === owner()?.contents &&
      (origin === policy.origin || origin === policy.origin + "/"),
  );
  partition.setPermissionRequestHandler((contents, permission, reply, details) =>
    reply(
      !retired &&
        loopbackPermission(permission) &&
        contents === owner()?.contents &&
        details.isMainFrame &&
        isWorktreePage(policy.origin, details.requestingUrl),
    ),
  );
  const denyDownload = (event: Electron.Event) => event.preventDefault();
  partition.on("will-download", denyDownload);
  return () => {
    if (retired) return;
    retired = true;
    partition.protocol.unhandle(WORKTREE_SCHEME);
    partition.webRequest.onBeforeRequest(null);
    partition.webRequest.onBeforeSendHeaders(null);
    partition.setPermissionCheckHandler(null);
    partition.setPermissionRequestHandler(null);
    partition.removeListener("will-download", denyDownload);
    void partition.closeAllConnections().catch(() => undefined);
    void partition.clearStorageData().catch(() => undefined);
  };
}
