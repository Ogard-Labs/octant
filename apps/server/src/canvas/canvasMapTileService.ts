import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  CANVAS_MAP_TILE_MAX_BYTES,
  CANVAS_MAP_TILE_MAX_CONCURRENT,
  CANVAS_MAP_TILE_MAX_PER_MINUTE,
  CANVAS_MAP_TILE_MEMORY_CACHE_MAX_ENTRIES,
  CANVAS_MAP_TILE_TIMEOUT_MS,
  canvasMapTileUpstreamUrl,
  parseCanvasMapTileCoords,
  sniffCanvasMapTileMediaType,
  type CanvasMapTileCoords,
  type CanvasMapTileMediaType,
} from "@octant/domain/canvas-map-tile-policy";
import { isPublicNetworkAddress } from "@octant/domain";
import { createPinnedFetch, defaultResolveAll } from "../harness/nativeHarnessWebFetch";

/**
 * Host-controlled opt-in map tile proxy with bounded in-memory and disk cache.
 *
 * The client sends only validated integer Web Mercator coordinates `(z, x, y)`,
 * never an arbitrary URL. Outbound requests happen only when a local user or
 * person-paired device explicitly enables tiles on a Canvas `map` block, go
 * only to the host's allowlisted OpenStreetMap origin over pinned public IPs,
 * refuse redirects, carry no cookies or credentials, and sniff raster bytes.
 */

export type CanvasMapTileRefusalReason =
  | "invalid-coords"
  | "rate-limited"
  | "too-many-at-once"
  | "redirect-refused"
  | "invalid-media-type"
  | "too-large"
  | "timed-out"
  | "unreachable";

export type CanvasMapTileFetchOutcome =
  | {
      readonly status: "ready";
      readonly mediaType: CanvasMapTileMediaType;
      readonly bytes: Uint8Array<ArrayBuffer>;
      readonly cached: boolean;
    }
  | {
      readonly status: "refused";
      readonly reason: CanvasMapTileRefusalReason;
      readonly message: string;
    };

export interface CanvasMapTileServiceOptions {
  /** Optional directory for persistent host tile cache (`<dataDir>/canvas-map-tiles`). */
  readonly cacheDir?: string;
  /** Optional transport override for unit tests. */
  readonly fetch?: (
    url: URL,
    init: { readonly headers: Readonly<Record<string, string>>; readonly signal: AbortSignal },
  ) => Promise<Response>;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

export interface CanvasMapTileService {
  fetchTile(input: {
    readonly z: string | number | null | undefined;
    readonly x: string | number | null | undefined;
    readonly y: string | number | null | undefined;
  }): Promise<CanvasMapTileFetchOutcome>;
}

const MINUTE_MS = 60_000;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const UPSTREAM_HEADERS: Readonly<Record<string, string>> = {
  accept: "image/png,image/webp,image/jpeg",
  "user-agent": "Octant/1.0 (+https://github.com/Ogard-Labs/octant)",
};

interface CachedTile {
  readonly mediaType: CanvasMapTileMediaType;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

function refused(reason: CanvasMapTileRefusalReason, message: string): CanvasMapTileFetchOutcome {
  return { status: "refused", reason, message };
}

async function readBoundedBytes(
  response: Response,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > limit) return undefined;
    return new Uint8Array(buffer);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const combined = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function toArrayBufferBytes(input: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(input.byteLength));
  copy.set(input);
  return copy;
}

export function createCanvasMapTileService(
  options: CanvasMapTileServiceOptions = {},
): CanvasMapTileService {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? CANVAS_MAP_TILE_TIMEOUT_MS;
  const pinnedFetch =
    options.fetch ??
    ((
      url: URL,
      init: { readonly headers: Readonly<Record<string, string>>; readonly signal: AbortSignal },
    ) =>
      createPinnedFetch({
        resolveAll: defaultResolveAll,
        isPrivate: (address) => !isPublicNetworkAddress(address),
      })(url, {
        headers: init.headers,
        signal: init.signal,
        redirect: "manual",
      }));

  const memoryCache = new Map<string, CachedTile>();
  const inFlight = new Map<string, Promise<CanvasMapTileFetchOutcome>>();
  let activeUpstream = 0;
  let recentUpstreamStarts: number[] = [];

  const rememberInMemory = (key: string, tile: CachedTile): void => {
    memoryCache.delete(key);
    memoryCache.set(key, tile);
    while (memoryCache.size > CANVAS_MAP_TILE_MEMORY_CACHE_MAX_ENTRIES) {
      const oldest = memoryCache.keys().next().value;
      if (oldest === undefined) break;
      memoryCache.delete(oldest);
    }
  };

  const diskPathFor = (coords: CanvasMapTileCoords): string | undefined =>
    options.cacheDir === undefined
      ? undefined
      : join(options.cacheDir, String(coords.z), String(coords.x), `${String(coords.y)}.tile`);

  const readFromDisk = async (coords: CanvasMapTileCoords): Promise<CachedTile | undefined> => {
    const filePath = diskPathFor(coords);
    if (filePath === undefined) return undefined;
    try {
      const raw = await readFile(filePath);
      if (raw.byteLength === 0 || raw.byteLength > CANVAS_MAP_TILE_MAX_BYTES) return undefined;
      const bytes = toArrayBufferBytes(raw);
      const mediaType = sniffCanvasMapTileMediaType(bytes);
      if (mediaType === undefined) return undefined;
      return { mediaType, bytes };
    } catch {
      return undefined;
    }
  };

  const writeToDisk = async (coords: CanvasMapTileCoords, tile: CachedTile): Promise<void> => {
    const filePath = diskPathFor(coords);
    if (filePath === undefined || options.cacheDir === undefined) return;
    const dir = join(options.cacheDir, String(coords.z), String(coords.x));
    const tmpPath = join(dir, `${String(coords.y)}.${randomUUID()}.tmp`);
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(tmpPath, tile.bytes);
      await rename(tmpPath, filePath);
    } catch {
      // Cache persistence is best-effort; memory cache already holds the tile.
    }
  };

  const fetchUpstream = async (
    key: string,
    coords: CanvasMapTileCoords,
  ): Promise<CanvasMapTileFetchOutcome> => {
    const diskCached = await readFromDisk(coords);
    if (diskCached !== undefined) {
      rememberInMemory(key, diskCached);
      return { status: "ready", ...diskCached, cached: true };
    }

    const currentTime = now();
    recentUpstreamStarts = recentUpstreamStarts.filter((at) => currentTime - at < MINUTE_MS);
    if (activeUpstream >= CANVAS_MAP_TILE_MAX_CONCURRENT) {
      return refused("too-many-at-once", "Too many map tiles are loading at once.");
    }
    if (recentUpstreamStarts.length >= CANVAS_MAP_TILE_MAX_PER_MINUTE) {
      return refused("rate-limited", "Map tile rate limit reached; try again shortly.");
    }

    activeUpstream += 1;
    recentUpstreamStarts.push(currentTime);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const url = new URL(canvasMapTileUpstreamUrl(coords));
      const response = await pinnedFetch(url, {
        headers: UPSTREAM_HEADERS,
        signal: controller.signal,
      });
      if (REDIRECT_STATUSES.has(response.status)) {
        await response.body?.cancel();
        return refused("redirect-refused", "Map tile server redirected the request.");
      }
      if (!response.ok) {
        await response.body?.cancel();
        return refused(
          "unreachable",
          `Map tile server returned status ${String(response.status)}.`,
        );
      }
      const declaredLength = Number(response.headers.get("content-length") ?? "0");
      if (declaredLength > CANVAS_MAP_TILE_MAX_BYTES) {
        await response.body?.cancel();
        return refused("too-large", "Map tile exceeded the size limit.");
      }
      const bytes = await readBoundedBytes(response, CANVAS_MAP_TILE_MAX_BYTES);
      if (bytes === undefined) {
        return refused("too-large", "Map tile exceeded the size limit.");
      }
      const mediaType = sniffCanvasMapTileMediaType(bytes);
      if (mediaType === undefined) {
        return refused("invalid-media-type", "Map tile response was not a valid raster image.");
      }
      const tile: CachedTile = { mediaType, bytes };
      rememberInMemory(key, tile);
      await writeToDisk(coords, tile);
      return { status: "ready", mediaType, bytes, cached: false };
    } catch {
      return refused(
        timedOut ? "timed-out" : "unreachable",
        timedOut ? "Map tile request timed out." : "Map tile server could not be reached.",
      );
    } finally {
      clearTimeout(timer);
      activeUpstream -= 1;
    }
  };

  return {
    async fetchTile(input) {
      const parsed = parseCanvasMapTileCoords(input);
      if (parsed.status === "invalid") {
        return refused("invalid-coords", parsed.reason);
      }
      const key = `${String(parsed.z)}/${String(parsed.x)}/${String(parsed.y)}`;
      const hit = memoryCache.get(key);
      if (hit !== undefined) {
        // Touch for LRU ordering.
        memoryCache.delete(key);
        memoryCache.set(key, hit);
        return { status: "ready", mediaType: hit.mediaType, bytes: hit.bytes, cached: true };
      }
      const pending = inFlight.get(key);
      if (pending !== undefined) return pending;
      const promise = fetchUpstream(key, parsed).finally(() => {
        inFlight.delete(key);
      });
      inFlight.set(key, promise);
      return promise;
    },
  };
}
