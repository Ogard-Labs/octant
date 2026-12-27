// What both forwarders of a paired computer's dev server do to a page's
// requests and answers: the desktop's, which runs in Node
// (`remoteServerForwarder`), and the phone's, which has no Node at all
// (`mobileSiteForwarder`). It imports nothing of either platform.

import type { RemoteServerRelayHeader } from "@octant/domain";

/** What a forwarder answers in place of the page: a status and a sentence for the person. */
export interface PageRefusal {
  readonly status: number;
  readonly message: string;
  readonly extra?: Readonly<Record<string, string>>;
}

/**
 * Octant's signed headers replace the page's of the same name, and the proxy
 * session cookie joins the page's own cookies in one `Cookie` header.
 */
export function withSignature(
  headers: ReadonlyArray<RemoteServerRelayHeader>,
  signed: Readonly<Record<string, string>>,
): ReadonlyArray<RemoteServerRelayHeader> {
  const signedNames = new Set(Object.keys(signed).map((name) => name.toLowerCase()));
  const merged: RemoteServerRelayHeader[] = [];
  let pageCookies: string | undefined;
  for (const [name, value] of headers) {
    if (name === "cookie") pageCookies = value;
    else if (!signedNames.has(name)) merged.push([name, value]);
  }
  for (const [rawName, value] of Object.entries(signed)) {
    const name = rawName.toLowerCase();
    merged.push([
      name,
      name === "cookie" && pageCookies !== undefined ? `${pageCookies}; ${value}` : value,
    ]);
  }
  if (!signedNames.has("cookie") && pageCookies !== undefined) merged.push(["cookie", pageCookies]);
  return merged;
}

export const PAGE_STYLE =
  "body{font:15px/1.5 -apple-system,system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;color:#1d1d1f;background:#fff}p{max-width:32rem;padding:0 16px}@media (prefers-color-scheme:dark){body{color:#f5f5f7;background:#1d1d1f}}";

/** A page a forwarder answers itself runs no script and loads nothing. */
export const REFUSAL_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
} as const;

export function refusalHtml(message: string): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Octant</title><style>${PAGE_STYLE}</style><p>${escapeHtml(message)}</p>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
