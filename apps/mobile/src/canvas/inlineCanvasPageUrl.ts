import { CANVAS_DESIGN_BRIDGE_CHANNEL } from "@octant/contracts/canvas";

export interface InlineCanvasPageProps {
  readonly src: string;
  readonly title: string;
  readonly initialHeight?: number;
  readonly onStop?: (note: string) => void;
  readonly testID?: string;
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

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Local shell HTML loaded inside the native WebView (`baseUrl: "about:blank"`)
 * so the paired computer's `/api/canvas/design-page?ticket=...` page loads
 * inside a sandboxed `<iframe sandbox="allow-scripts">` (sending
 * `Sec-Fetch-Dest: iframe` and matching desktop/web's opaque-origin sandbox)
 * while forwarding `CANVAS_DESIGN_BRIDGE_CHANNEL` height messages back to React
 * Native.
 */
export function inlineCanvasHostShellHtml(src: string, title: string): string {
  const safeSrc = escapeHtmlAttribute(src);
  const safeTitle = escapeHtmlAttribute(title);
  const channel = JSON.stringify(CANVAS_DESIGN_BRIDGE_CHANNEL);
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;display:block;background:transparent;overflow:hidden;}</style>",
    "</head><body>",
    `<iframe id="octant-frame" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${safeSrc}" title="${safeTitle}"></iframe>`,
    "<script>(function(){",
    '"use strict";',
    `var channel=${channel};`,
    'var frame=document.getElementById("octant-frame");',
    'window.addEventListener("message",function(event){',
    "if(!frame||event.source!==frame.contentWindow)return;",
    "var d=event.data;",
    'if(!d||typeof d!=="object"||d.channel!==channel||d.type!=="height")return;',
    'if(typeof d.height!=="number"||!isFinite(d.height))return;',
    'if(window.ReactNativeWebView&&typeof window.ReactNativeWebView.postMessage==="function"){',
    "window.ReactNativeWebView.postMessage(JSON.stringify({height:d.height}));",
    "}",
    "});",
    "})();</script>",
    "</body></html>",
  ].join("");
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
  const isShellUrl = url === "about:blank" || url === "about:srcdoc";
  if (request.isTopFrame === false) {
    return url === expectedSrc || isShellUrl;
  }
  return isShellUrl;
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
