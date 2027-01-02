import {
  PACKAGE_FETCH_USER_AGENT,
  createPackageFetch,
  type PackageFetch,
} from "../extensions/packageHttps";
import { readBoundedResponseBody } from "../extensions/boundedResponseBody";
import { NPM_VERSION_PATTERN } from "../extensions/npmRegistry";

const NPM_REGISTRY_URL = "https://registry.npmjs.org";
const MAX_DIST_TAGS_BYTES = 16 * 1024;
const FOUND_TTL_MS = 24 * 60 * 60 * 1000;
/** A failed lookup is retried within the hour, not on every Settings visit. */
const MISS_TTL_MS = 60 * 60 * 1000;

export interface ProviderLatestVersionOptions {
  readonly fetch?: PackageFetch;
  /** False when the person turned package downloads off; then nothing leaves the host. */
  readonly isAllowed?: () => boolean;
  readonly now?: () => number;
}

/**
 * Reads a CLI's newest release from its npm `latest` dist-tag or an official
 * HTTPS plain-text version feed (such as Grok Build 2.0's unified release
 * channel). The request is a plain GET with no task data or account identifier
 * and only the constrained package User-Agent. Results are cached for a day
 * and every failure (offline, refused, malformed) answers `undefined`.
 */
export function createProviderLatestVersionCheck(
  options: ProviderLatestVersionOptions = {},
): (source: string) => Promise<string | undefined> {
  const fetchImpl = createPackageFetch({
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.isAllowed === undefined ? {} : { isAllowed: options.isAllowed }),
  });
  const now = options.now ?? Date.now;
  const cache = new Map<
    string,
    { readonly version: string | undefined; readonly expires: number }
  >();
  const lookup = async (source: string): Promise<string | undefined> => {
    try {
      const isPlainFeed = source.startsWith("https://");
      const url = isPlainFeed ? source : `${NPM_REGISTRY_URL}/-/package/${source}/dist-tags`;
      const response = await fetchImpl(url, {
        headers: {
          accept: isPlainFeed ? "text/plain" : "application/json",
          "user-agent": PACKAGE_FETCH_USER_AGENT,
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return undefined;
      const bytes = await readBoundedResponseBody(
        response,
        MAX_DIST_TAGS_BYTES,
        "Provider latest-version response is too large.",
      );
      const text = new TextDecoder().decode(bytes);
      if (isPlainFeed) {
        const latest = text.trim();
        return NPM_VERSION_PATTERN.test(latest) ? latest : undefined;
      }
      const tags: unknown = JSON.parse(text);
      const latest =
        typeof tags === "object" && tags !== null && "latest" in tags ? tags.latest : undefined;
      return typeof latest === "string" && NPM_VERSION_PATTERN.test(latest) ? latest : undefined;
    } catch {
      return undefined;
    }
  };
  return async (source) => {
    const cached = cache.get(source);
    if (cached !== undefined && cached.expires > now()) return cached.version;
    // A turned-off preference is not cached: turning it back on checks at once.
    if (options.isAllowed?.() === false) return undefined;
    const version = await lookup(source);
    cache.set(source, {
      version,
      expires: now() + (version === undefined ? MISS_TTL_MS : FOUND_TTL_MS),
    });
    return version;
  };
}
