import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { BrowserWindowConstructorOptions } from "electron";
import { DESKTOP_FLAVOR_IDENTITIES } from "@octant/host-runtime";
import { NATIVE_MAIN_AUTHORITY_HEADER } from "@octant/contracts/nightly-browser";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { WindowBounds } from "./nativeWindowState";
import type { WindowPresentation } from "./windowPresentation";
import { createRendererNavigationPolicy } from "./rendererNavigationPolicy";

const RENDERER_IDENTITY_HEADER = "x-octant-renderer-identity";

export interface TrustedRendererRequestContext {
  readonly serverOrigin: string;
  readonly rendererIdentity: string;
  readonly developmentOrigin?: string;
}

export interface RendererPreconnectSession {
  readonly preconnect: (options: { readonly url: string; readonly numSockets: number }) => void;
}

/**
 * Starts Chromium's loopback handshakes while native window state and authority
 * are prepared. This is best-effort: connection warming must never become a
 * new reason the desktop cannot open.
 */
export function preconnectRendererOrigins(
  rendererSession: RendererPreconnectSession,
  options: { readonly serverUrl: string; readonly developmentUrl?: string },
): void {
  const origins = new Map<string, number>();
  const add = (value: string, sockets: number): void => {
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      origins.set(url.origin, Math.max(origins.get(url.origin) ?? 0, sockets));
    } catch {
      // A malformed development override is handled by the later navigation.
    }
  };
  add(options.serverUrl, 2);
  if (options.developmentUrl !== undefined) add(options.developmentUrl, 1);
  for (const [url, numSockets] of origins) {
    try {
      rendererSession.preconnect({ url, numSockets });
    } catch {
      // Chromium may reject warming while its network service is recovering.
    }
  }
}

export function decorateTrustedRendererHeaders(input: {
  readonly requestHeaders: Readonly<Record<string, string>>;
  readonly requestUrl: string;
  readonly frameUrl?: string;
  readonly context?: TrustedRendererRequestContext;
}): Record<string, string> {
  const requestHeaders = { ...input.requestHeaders };
  for (const name of Object.keys(requestHeaders)) {
    if (
      name.toLowerCase() === RENDERER_IDENTITY_HEADER ||
      name.toLowerCase() === "x-octant-human-presentation" ||
      name.toLowerCase() === NATIVE_MAIN_AUTHORITY_HEADER
    )
      delete requestHeaders[name];
  }
  if (
    input.context !== undefined &&
    isTrustedRendererShellRequest(input.requestUrl, input.frameUrl, input.context)
  ) {
    requestHeaders[RENDERER_IDENTITY_HEADER] = input.context.rendererIdentity;
  }
  return requestHeaders;
}

export function createTrustedRendererRequestRegistry() {
  const contexts = new Map<number, TrustedRendererRequestContext>();
  return Object.freeze({
    get: (webContentsId: number): TrustedRendererRequestContext | undefined =>
      contexts.get(webContentsId),
    set: (webContentsId: number, context: TrustedRendererRequestContext): void => {
      contexts.set(webContentsId, context);
    },
    remove: (webContentsId: number): void => {
      contexts.delete(webContentsId);
    },
  });
}

function isTrustedRendererShellRequest(
  requestUrl: string,
  frameUrl: string | undefined,
  context: TrustedRendererRequestContext,
): boolean {
  let parsedRequest: URL;
  try {
    parsedRequest = new URL(requestUrl);
  } catch {
    return false;
  }
  if (
    parsedRequest.origin !== context.serverOrigin ||
    (!parsedRequest.pathname.startsWith("/api/shell/") && parsedRequest.pathname !== "/api/shell")
  ) {
    return false;
  }
  if (frameUrl === undefined) return false;
  if (context.developmentOrigin !== undefined) {
    return safeOrigin(frameUrl) === context.developmentOrigin;
  }
  return isPackagedRendererUrl(frameUrl);
}

export function createMainBrowserWindowOptions(options: {
  readonly bounds: WindowBounds;
  readonly productName?: string;
  readonly capability: string;
  readonly windowId: string;
  readonly initialProjectId?: string;
  readonly initialThreadMode?: FolderBoundRoute;
  readonly initialThreadId?: string;
  readonly localUpdatePreferences?: boolean;
  /** An Octant Nightly client window, whose bridge omits Octant-only administration. */
  readonly nightlyClient?: boolean;
  readonly applicationFlavor?: "stable" | "nightly";
  /** Nightly's running Data role; present only where Nightly offers the choice. */
  readonly applicationData?: "octant" | "test-data";
  readonly preloadPath: string;
  readonly browserWindow: WindowPresentation["browserWindow"];
}): BrowserWindowConstructorOptions {
  if ((options.initialThreadMode === undefined) !== (options.initialThreadId === undefined)) {
    throw new Error("Octant received an incomplete initial thread target.");
  }
  if (options.initialThreadMode !== undefined && options.initialProjectId === undefined) {
    throw new Error("Octant initial thread target requires a Project.");
  }
  return {
    ...options.bounds,
    minWidth: 900,
    minHeight: 600,
    ...options.browserWindow,
    show: false,
    title: options.productName ?? "Octant",
    // The glass stays lit when the window is not in front. Following the
    // window let macOS swap in its inactive material, and behind the nearly
    // clear sheet a thread then read as solid black beside a grey sidebar.
    visualEffectState: "active",
    webPreferences: {
      contextIsolation: true,
      additionalArguments: [
        ...(options.applicationFlavor === "nightly" &&
        options.productName === DESKTOP_FLAVOR_IDENTITIES.nightly.productName
          ? [
              "--octant-application-flavor=nightly",
              `--octant-application-name=${DESKTOP_FLAVOR_IDENTITIES.nightly.productName}`,
              ...(options.applicationData === undefined
                ? []
                : [`--octant-application-data=${options.applicationData}`]),
            ]
          : []),
        ...(options.localUpdatePreferences === true ? ["--octant-local-update-preferences"] : []),
        ...(options.nightlyClient === true ? ["--octant-nightly-client"] : []),
        `--octant-project-capability=${options.capability}`,
        `--octant-window-id=${options.windowId}`,
        ...(options.initialProjectId === undefined
          ? []
          : [`--octant-initial-project-id=${options.initialProjectId}`]),
        ...(options.initialThreadMode === undefined || options.initialThreadId === undefined
          ? []
          : [
              `--octant-initial-thread-mode=${options.initialThreadMode}`,
              `--octant-initial-thread-id=${options.initialThreadId}`,
            ]),
      ],
      nodeIntegration: false,
      preload: options.preloadPath,
      sandbox: true,
      webSecurity: true,
    },
  };
}

function safeOrigin(value: string): string | undefined {
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}
const packagedRendererNavigationPolicy = createRendererNavigationPolicy({
  packagedRendererPath: resolve(
    fileURLToPath(new URL("../../../apps/web/dist/index.html", import.meta.url)),
  ),
});

function isPackagedRendererUrl(value: string): boolean {
  return packagedRendererNavigationPolicy.allows(value);
}
