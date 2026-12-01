import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * The base URL a product client builds its paths against over a phone's
 * paired session. The session owns the destination, so only the path and
 * query of a request are used; product clients insist on a loopback base.
 */
export const MOBILE_PRODUCT_BASE_URL = "http://127.0.0.1";

/**
 * The window capability is how a desktop window proves itself; a paired phone
 * proves itself with its session, so the header never travels over it.
 */
const WINDOW_CAPABILITY_HEADER = "x-octant-window-capability";

/**
 * A `fetch` over a phone's paired session, so the shared product clients (the
 * Code client, the Apple toolchain client) reach a paired host unchanged.
 * String and byte bodies are the only ones those clients send.
 */
export function createMobileProductFetch(
  transport: MobileRemoteTransport,
): typeof globalThis.fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    delete headers[WINDOW_CAPABILITY_HEADER];
    const contentType = headers["content-type"];
    delete headers["content-type"];
    const body =
      typeof init?.body === "string" || init?.body instanceof Uint8Array ? init.body : undefined;
    return transport.authenticatedFetch({
      method: init?.method ?? "GET",
      path: url.pathname,
      ...(url.search === "" ? {} : { query: url.search }),
      ...(body === undefined ? {} : { body }),
      ...(Object.keys(headers).length === 0 ? {} : { headers }),
      ...(contentType === undefined ? {} : { contentType }),
      ...(init?.signal == null ? {} : { signal: init.signal }),
    });
  };
}
