import type { BrowserThreadScope } from "@octant/contracts/browser-automation-rpc";
import type { ToolActionRequest } from "@octant/contracts/tool-actions";

/** One tool-action envelope for a host-owned Browser request under `scope`. */
export function makeBrowserToolAction(
  scope: BrowserThreadScope,
  intent: string,
): ToolActionRequest {
  return {
    actionId: crypto.randomUUID() as ToolActionRequest["actionId"],
    correlationId: crypto.randomUUID() as ToolActionRequest["correlationId"],
    capability: { id: "browser-automation" as ToolActionRequest["capability"]["id"], version: 1 },
    authority: scope.authority,
    intent,
    approval: { kind: "not-required" },
  };
}

// A server on this computer rarely has a certificate, so an address there that
// names no scheme means plain http.
const THIS_COMPUTER =
  /^(?:localhost|[a-z0-9-]+\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(?=[:/?#]|$)/i;

export function normalizeBrowserUrl(value: string): string {
  const trimmed = value.trim();
  const scheme = THIS_COMPUTER.test(trimmed) ? "http" : "https";
  const url = new URL(trimmed.includes("://") ? trimmed : `${scheme}://${trimmed}`);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError("Browser supports HTTP and HTTPS addresses only.");
  }
  return url.toString();
}

/**
 * The size a page should open at to be read at full size in the pane that will
 * show it, kept within the sizes a page may take. `taken` is height the pane
 * gives to something else once the page is open. Nothing when the pane has not
 * been laid out.
 */
export function openingViewport(
  pane: { readonly clientWidth: number; readonly clientHeight: number } | null,
  taken = 0,
): { readonly width: number; readonly height: number } | undefined {
  if (pane === null || pane.clientWidth <= 0 || pane.clientHeight <= 0) return undefined;
  return {
    width: Math.min(3840, Math.max(320, Math.round(pane.clientWidth))),
    height: Math.min(2160, Math.max(320, Math.round(pane.clientHeight - taken))),
  };
}
