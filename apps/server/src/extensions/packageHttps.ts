/** Constrained, version-free User-Agent for provider checks and Connector downloads. */
export const PACKAGE_FETCH_USER_AGENT = "octant-packages";

/**
 * Header names package HTTPS is allowed to send. Anything else would
 * widen disclosure beyond the documented fetch posture.
 */
export const PACKAGE_FETCH_ALLOWED_HEADER_NAMES = ["accept", "user-agent"] as const;

export class PackageFetchesDisabledError extends Error {
  override readonly name = "PackageFetchesDisabledError";

  constructor(message = "Package downloads are turned off in Settings.") {
    super(message);
  }
}

/**
 * Callable used for package HTTPS. Narrower than `typeof fetch`
 * so Bun's `fetch.preconnect` (and similar function-object members) are not
 * required on wrappers or test doubles.
 */
export type PackageFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface PackageFetchOptions {
  readonly fetch?: PackageFetch;
  /** When false, no request leaves the host. Defaults to allowed. */
  readonly isAllowed?: () => boolean;
}

/**
 * Wrap `fetch` so package callers cannot omit the constrained User-Agent
 * or contact a registry when the host preference is off.
 */
export function createPackageFetch(options: PackageFetchOptions = {}): PackageFetch {
  const base = options.fetch ?? globalThis.fetch;
  const isAllowed = options.isAllowed ?? (() => true);
  return async (input, init) => {
    if (!isAllowed()) {
      throw new PackageFetchesDisabledError();
    }
    const headers = packageRequestHeaders(init?.headers);
    return base(input, {
      ...init,
      headers,
      ...(init?.redirect === undefined ? { redirect: "error" } : {}),
    });
  };
}

/**
 * Build request headers with the constrained User-Agent. Callers may set
 * `Accept`; every other name is dropped so the wire stay on the allowlist.
 */
export function packageRequestHeaders(incoming?: HeadersInit): Record<string, string> {
  const source = new Headers(incoming);
  const accept = source.get("accept");
  const headers: Record<string, string> = {
    "user-agent": PACKAGE_FETCH_USER_AGENT,
  };
  if (accept !== null && accept.trim() !== "") {
    headers.accept = accept.trim();
  }
  return headers;
}

/** True when every header name is on the package allowlist. */
export function packageHeadersAreAllowlisted(headers: HeadersInit | undefined): boolean {
  const names = [...new Headers(headers).keys()].map((name) => name.toLowerCase());
  return names.every((name) =>
    (PACKAGE_FETCH_ALLOWED_HEADER_NAMES as ReadonlyArray<string>).includes(name),
  );
}
