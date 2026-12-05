import { CANVAS_MAX_MAP_ZOOM, CANVAS_MIN_MAP_ZOOM } from "@octant/contracts/canvas";

/**
 * Pure policy for Octant's opt-in host-proxied map tiles.
 *
 * The client sends only three bounded integers (`z`, `x`, `y`), never an
 * arbitrary URL or tile template. The host constructs the upstream address on
 * its own allowlisted OpenStreetMap origin, checks that every resolved IP is
 * public, refuses redirects, bounds size and rate, and sniffs raster bytes.
 */

export const CANVAS_MAP_TILE_ORIGIN = "https://tile.openstreetmap.org" as const;
export const CANVAS_MAP_TILE_ATTRIBUTION = "© OpenStreetMap contributors" as const;
export const CANVAS_MAP_TILE_MAX_BYTES = 512 * 1024;
export const CANVAS_MAP_TILE_TIMEOUT_MS = 10_000;
export const CANVAS_MAP_TILE_MAX_CONCURRENT = 6;
export const CANVAS_MAP_TILE_MAX_PER_MINUTE = 120;
export const CANVAS_MAP_TILE_MEMORY_CACHE_MAX_ENTRIES = 512;

export interface CanvasMapTileCoords {
  readonly z: number;
  readonly x: number;
  readonly y: number;
}

export type CanvasMapTileCoordsOutcome =
  | ({ readonly status: "valid" } & CanvasMapTileCoords)
  | { readonly status: "invalid"; readonly reason: string };

const INTEGER_TOKEN = /^\d+$/;

function parseNonNegativeInt(raw: string | number | null | undefined): number | undefined {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw >= 0 ? raw : undefined;
  }
  if (typeof raw === "string" && INTEGER_TOKEN.test(raw)) {
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

/** Validates Web Mercator slippy-map tile indices (`0 <= z <= 18`, `0 <= x,y < 2^z`). */
export function parseCanvasMapTileCoords(input: {
  readonly z: string | number | null | undefined;
  readonly x: string | number | null | undefined;
  readonly y: string | number | null | undefined;
}): CanvasMapTileCoordsOutcome {
  const z = parseNonNegativeInt(input.z);
  const x = parseNonNegativeInt(input.x);
  const y = parseNonNegativeInt(input.y);
  if (z === undefined || x === undefined || y === undefined) {
    return {
      status: "invalid",
      reason: "Tile coordinates z, x, and y must be non-negative integers.",
    };
  }
  if (z < CANVAS_MIN_MAP_ZOOM || z > CANVAS_MAX_MAP_ZOOM) {
    return {
      status: "invalid",
      reason: `Tile zoom must be between ${String(CANVAS_MIN_MAP_ZOOM)} and ${String(CANVAS_MAX_MAP_ZOOM)}.`,
    };
  }
  const limit = 2 ** z;
  if (x >= limit || y >= limit) {
    return {
      status: "invalid",
      reason: `Tile indices x and y must be below ${String(limit)} at zoom ${String(z)}.`,
    };
  }
  return { status: "valid", z, x, y };
}

/** Builds the allowlisted upstream tile URL from validated integer coordinates. */
export function canvasMapTileUpstreamUrl(coords: CanvasMapTileCoords): string {
  return `${CANVAS_MAP_TILE_ORIGIN}/${String(coords.z)}/${String(coords.x)}/${String(coords.y)}.png`;
}

export type CanvasMapTileMediaType = "image/png" | "image/jpeg" | "image/webp";

/** Sniffs PNG, JPEG, or WebP magic bytes so non-image upstream bodies never reach the client. */
export function sniffCanvasMapTileMediaType(bytes: Uint8Array): CanvasMapTileMediaType | undefined {
  if (bytes.byteLength < 12) return undefined;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return undefined;
}
