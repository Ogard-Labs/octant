export type RouteHandler = (request: Request) => Promise<Response | undefined>;

export interface RouteEntry {
  /**
   * Optional first-segment names after `/api/` (or `"/"` for root) that this
   * handler serves. Entries without `segments` run for every request in
   * registration order.
   */
  readonly segments?: ReadonlyArray<string>;
  readonly handle: RouteHandler;
}

const API_PREFIX = "/api/";

/**
 * Extracts the routing bucket key: the segment immediately after `/api/` for
 * API routes, or the pathname itself otherwise.
 */
export function routeSegmentOf(pathname: string): string {
  if (!pathname.startsWith(API_PREFIX)) return pathname;
  const slash = pathname.indexOf("/", API_PREFIX.length);
  return slash === -1
    ? pathname.slice(API_PREFIX.length)
    : pathname.slice(API_PREFIX.length, slash);
}

/**
 * Dispatches requests to the registered route handlers matching the URL's
 * API segment in exact registration order, optionally falling back to any
 * remaining handlers only if the bucket returns `undefined`.
 */
export function createPrefixRouteDispatcher(
  entries: ReadonlyArray<RouteEntry>,
  options?: { readonly fallbackOnMiss?: boolean },
): (request: Request, pathname?: string) => Promise<Response | undefined> {
  const fallbackOnMiss = options?.fallbackOnMiss ?? true;
  const knownSegments = new Set<string>();
  for (const entry of entries) {
    if (entry.segments === undefined) continue;
    for (const segment of entry.segments) knownSegments.add(segment);
  }
  const buckets = new Map<string, ReadonlyArray<number>>();
  const unprefixedIndices: number[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    if (entries[index]?.segments === undefined) unprefixedIndices.push(index);
  }
  for (const segment of knownSegments) {
    const indices: number[] = [];
    for (let index = 0; index < entries.length; index += 1) {
      const segments = entries[index]?.segments;
      if (segments === undefined || segments.includes(segment)) indices.push(index);
    }
    buckets.set(segment, indices);
  }

  return async (request: Request, pathname?: string): Promise<Response | undefined> => {
    const resolvedPathname = pathname ?? new URL(request.url).pathname;
    const segment = routeSegmentOf(resolvedPathname);
    const primary = buckets.get(segment) ?? unprefixedIndices;
    for (const index of primary) {
      const entry = entries[index];
      if (entry === undefined) continue;
      const response = await entry.handle(request);
      if (response !== undefined) return response;
    }
    // Fallback preserves exact behavior for any route whose segment was not
    // declared yet or for true 404s without skipping earlier un-tried handlers.
    if (!fallbackOnMiss || primary.length === entries.length) return undefined;
    const tried = new Set(primary);
    for (let index = 0; index < entries.length; index += 1) {
      if (tried.has(index)) continue;
      const entry = entries[index];
      if (entry === undefined) continue;
      const response = await entry.handle(request);
      if (response !== undefined) return response;
    }
    return undefined;
  };
}
