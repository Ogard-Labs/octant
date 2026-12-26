import { CANVAS_DESIGN_BRIDGE_CHANNEL, type CanvasFrameTheme } from "@octant/contracts/canvas";

export interface InlineCanvasPageProps {
  readonly src: string;
  /**
   * Ticketed HTML document already fetched over the phone's pinned transport.
   * When present on native, `InlineCanvasPage.native.tsx` renders it inside a
   * sandboxed `srcdoc` iframe so self-signed host TLS certificates never depend
   * on the WebView's unpinned networking stack.
   */
  readonly html?: string | undefined;
  readonly frameTheme?: CanvasFrameTheme | undefined;
  readonly title: string;
  readonly initialHeight?: number;
  readonly onStop?: (note: string) => void;
  readonly testID?: string;
}

/** Send colors to the local WebView shell as data, including changes made during startup. */
export function inlineCanvasThemeMessage(theme: CanvasFrameTheme): string {
  return JSON.stringify({
    channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
    type: "theme",
    scheme: theme.scheme,
    tokens: theme.tokens,
  });
}

export const INLINE_CANVAS_MIN_HEIGHT = 140;
export const INLINE_CANVAS_MAX_HEIGHT = 680;
export const INLINE_CANVAS_DEFAULT_HEIGHT = 320;

/**
 * Validates that a design-page URL resolves strictly to the paired host's
 * single-use ticketed path, with no embedded userinfo and matching origin.
 */
export function resolveInlineCanvasPageUrl(origin: string, pagePath: string): string | undefined {
  if (!/^\/api\/canvas\/design-page\?ticket=[A-Za-z0-9_-]{43}$/.test(pagePath)) {
    return undefined;
  }
  try {
    const base = new URL(origin);
    if (base.username.length > 0 || base.password.length > 0) return undefined;
    if (base.protocol !== "https:" && base.protocol !== "http:") return undefined;
    const full = new URL(pagePath, base);
    if (full.origin !== base.origin || full.pathname !== "/api/canvas/design-page") {
      return undefined;
    }
    return full.toString();
  } catch {
    return undefined;
  }
}

/**
 * Returns the paired host's origin URL (with trailing slash) to use as the
 * local WebView shell's `baseUrl`, so the embedded `<iframe src="...">` sends
 * `Sec-Fetch-Site: same-origin` and `Sec-Fetch-Dest: iframe` without loosening
 * the server's remote origin policy. The untrusted design itself still runs in
 * an opaque origin because `<iframe sandbox="allow-scripts">` omits
 * `allow-same-origin` and the server repeats `sandbox allow-scripts` in CSP.
 */
export function inlineCanvasHostBaseUrl(src: string): string {
  try {
    const parsed = new URL(src);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `${parsed.origin}/`;
    }
  } catch {
    // Fall back to about:blank if a caller ever passes a non-URL string.
  }
  return "about:blank";
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Both shells receive native messages on window (iOS) or document (Android).
 * Capture covers both targets once, including non-bubbling document events.
 * Only the native bridge sends a string with no source. The sandboxed frame
 * can report its size but cannot send theme updates through the shell.
 */
const INLINE_CANVAS_BRIDGE = `<script>(function () {
  "use strict";
  var channel = ${JSON.stringify(CANVAS_DESIGN_BRIDGE_CHANNEL)};
  var frame = document.getElementById("octant-frame");
  window.addEventListener("message", function (event) {
    if (!frame || !frame.isConnected || !frame.contentWindow) return;
    var data = event.data;
    if (event.source === null && typeof data === "string") {
      try { data = JSON.parse(data); } catch { return; }
      if (!data || data.channel !== channel || data.type !== "theme") return;
      if ((data.scheme !== "light" && data.scheme !== "dark") || !Array.isArray(data.tokens)) return;
      frame.contentWindow.postMessage({
        channel: channel, type: "theme", scheme: data.scheme, tokens: data.tokens
      }, "*");
      return;
    }
    if (event.source !== frame.contentWindow) return;
    if (!data || typeof data !== "object" || data.channel !== channel || data.type !== "size") return;
    if (typeof data.height !== "number" || !isFinite(data.height)) return;
    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function") {
      window.ReactNativeWebView.postMessage(JSON.stringify({ height: data.height }));
    }
  }, true);
})();</script>`;

/**
 * Local shell HTML loaded inside the native WebView with `baseUrl` set to the
 * paired computer's origin so `/api/canvas/design-page?ticket=...` loads inside
 * a sandboxed `<iframe sandbox="allow-scripts">` (`Sec-Fetch-Dest: iframe`,
 * `Sec-Fetch-Site: same-origin`) while relaying `CANVAS_DESIGN_BRIDGE_CHANNEL`
 * `"size"` messages (`canvasDesignPage.ts`) back to React Native.
 */
export function inlineCanvasHostShellHtml(src: string, title: string): string {
  const safeSrc = escapeHtmlAttribute(src);
  const safeTitle = escapeHtmlAttribute(title);
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;display:block;background:transparent;overflow:hidden;}</style>",
    "</head><body>",
    `<iframe id="octant-frame" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${safeSrc}" title="${safeTitle}"></iframe>`,
    INLINE_CANVAS_BRIDGE,
    "</body></html>",
  ].join("");
}

/**
 * Local shell HTML wrapping already-fetched design page HTML inside an
 * `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="...">`
 * loaded under `about:blank` with a strict meta CSP (`connect-src 'none'`,
 * `frame-src about:`, `form-action 'none'`, `base-uri 'none'`, `object-src 'none'`).
 * Because the page bytes arrived through Octant's pinned transport, native
 * WebViews never contact the host's self-signed HTTPS listener directly.
 */
export function inlineCanvasSrcdocShellHtml(pageHtml: string, title: string): string {
  const safeDoc = escapeHtmlAttribute(pageHtml);
  const safeTitle = escapeHtmlAttribute(title);
  const csp =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src about:; form-action 'none'; base-uri 'none'; object-src 'none'";
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;display:block;background:transparent;overflow:hidden;}</style>",
    "</head><body>",
    `<iframe id="octant-frame" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${safeDoc}" title="${safeTitle}"></iframe>`,
    INLINE_CANVAS_BRIDGE,
    "</body></html>",
  ].join("");
}

/**
 * Navigation gate for a pinned-transport `srcdoc` shell: only `about:blank` and
 * `about:srcdoc` are ever permitted, blocking every network or external URL.
 */
export function inlineCanvasAllowsSrcdocLoad(request: {
  readonly url: string;
  readonly isTopFrame?: boolean | undefined;
}): boolean {
  return request.url === "about:blank" || request.url === "about:srcdoc";
}

/**
 * Decides whether a native WebView navigation should be allowed for the local
 * shell (top frame) and the embedded sandboxed design iframe (subframe).
 */
export function inlineCanvasAllowsLoad(
  expectedSrc: string,
  request: { readonly url: string; readonly isTopFrame?: boolean | undefined },
): boolean {
  const url = request.url;
  const isBlank = url === "about:blank" || url === "about:srcdoc";
  if (request.isTopFrame === false) {
    return url === expectedSrc || isBlank;
  }
  const baseUrl = inlineCanvasHostBaseUrl(expectedSrc);
  const baseNoSlash = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  return isBlank || url === baseUrl || url === baseNoSlash;
}

/** Parses and bounds a height message relayed from the WebView host shell. */
export function readInlineCanvasHeightMessage(raw: string): number | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const height = (parsed as { readonly height?: unknown }).height;
    if (typeof height !== "number" || !Number.isFinite(height)) return undefined;
    return Math.min(
      INLINE_CANVAS_MAX_HEIGHT,
      Math.max(INLINE_CANVAS_MIN_HEIGHT, Math.ceil(height)),
    );
  } catch {
    return undefined;
  }
}
