/**
 * Where a page of a paired computer's dev server may take the app's web view.
 * The page is untrusted, so its view shows that one site; anything else is
 * asked about, answered in words, or refused.
 */
export type SiteLoad =
  | { readonly kind: "load" }
  /** The page named its own server by the computer's address: the same path, on this page. */
  | { readonly kind: "move"; readonly url: string }
  /** Another server on that computer, which nothing on this phone answers for. */
  | { readonly kind: "other-local"; readonly address: string }
  /** Another site, opened in the phone's browser if the person says so. */
  | { readonly kind: "ask"; readonly url: string; readonly address: string }
  | { readonly kind: "refuse" };

const LOCAL_NAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);
/** What may be handed to the phone outside Octant. Any other scheme opens an app of the page's choosing. */
const OUTSIDE_SCHEMES: ReadonlySet<string> = new Set(["http:", "https:", "mailto:", "tel:"]);
const FRAME_SCHEMES: ReadonlySet<string> = new Set(["http:", "https:", "about:", "blob:", "data:"]);
const SHOWN_ADDRESS_LENGTH = 80;

export function judgeSiteLoad(
  page: { readonly origin: string; readonly serverPort: number },
  request: { readonly url: string; readonly isTopFrame?: boolean | undefined },
): SiteLoad {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return { kind: "refuse" };
  }
  // iOS asks about frames too. A frame shows inside the page, as in any browser.
  if (request.isTopFrame === false) {
    return FRAME_SCHEMES.has(url.protocol) ? { kind: "load" } : { kind: "refuse" };
  }
  if (url.origin === page.origin && url.protocol === "http:") return { kind: "load" };
  if (request.url === "about:blank") return { kind: "load" };
  if (!OUTSIDE_SCHEMES.has(url.protocol)) return { kind: "refuse" };
  if (LOCAL_NAMES.has(url.hostname)) {
    const port = url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
    return port === page.serverPort
      ? { kind: "move", url: `${page.origin}${url.pathname}${url.search}${url.hash}` }
      : { kind: "other-local", address: `localhost:${String(port)}` };
  }
  const address = url.host === "" ? request.url : url.host;
  return {
    kind: "ask",
    url: url.href,
    address:
      address.length > SHOWN_ADDRESS_LENGTH
        ? `${address.slice(0, SHOWN_ADDRESS_LENGTH)}…`
        : address,
  };
}

/** The path the page is on, for the address above it and for opening it there again. */
export function sitePath(origin: string, url: string): string | undefined {
  try {
    const at = new URL(url);
    return at.origin === origin && !at.pathname.startsWith("/.octant/")
      ? `${at.pathname}${at.search}`
      : undefined;
  } catch {
    return undefined;
  }
}
