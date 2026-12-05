import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CANVAS_MAP_TILE_MAX_BYTES,
  CANVAS_MAP_TILE_MAX_PER_MINUTE,
} from "@octant/domain/canvas-map-tile-policy";
import { createCanvasMapTileService } from "./canvasMapTileService";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

describe("createCanvasMapTileService", () => {
  it("fetches a valid tile from OpenStreetMap, caches in memory and on disk, and deduplicates concurrent loads", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "octant-map-tiles-"));
    tempDirs.push(cacheDir);
    const seenUrls: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const transport = vi.fn(async (url: URL) => {
      seenUrls.push(url.href);
      await gate;
      return new Response(VALID_PNG_BYTES, {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    });

    const service = createCanvasMapTileService({ cacheDir, fetch: transport });
    const first = service.fetchTile({ z: 12, x: 3592, y: 1621 });
    const concurrent = service.fetchTile({ z: 12, x: 3592, y: 1621 });
    releaseFirst();

    const [a, b] = await Promise.all([first, concurrent]);
    expect(a.status).toBe("ready");
    expect(b.status).toBe("ready");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(seenUrls).toEqual(["https://tile.openstreetmap.org/12/3592/1621.png"]);

    // Subsequent fetch hits memory cache without upstream calls.
    const memoryHit = await service.fetchTile({ z: 12, x: 3592, y: 1621 });
    expect(memoryHit).toMatchObject({ status: "ready", mediaType: "image/png", cached: true });
    expect(transport).toHaveBeenCalledTimes(1);

    // A fresh service instance pointing at the same disk cache serves from disk with zero upstream fetch.
    const freshTransport = vi.fn(async () => new Response("unreachable", { status: 500 }));
    const coldService = createCanvasMapTileService({ cacheDir, fetch: freshTransport });
    const diskHit = await coldService.fetchTile({ z: 12, x: 3592, y: 1621 });
    expect(diskHit).toMatchObject({ status: "ready", mediaType: "image/png", cached: true });
    expect(freshTransport).not.toHaveBeenCalled();
  });

  it("refuses invalid tile coordinates before touching the network", async () => {
    const transport = vi.fn();
    const service = createCanvasMapTileService({ fetch: transport });

    expect(await service.fetchTile({ z: 19, x: 0, y: 0 })).toMatchObject({
      status: "refused",
      reason: "invalid-coords",
    });
    expect(await service.fetchTile({ z: 2, x: 4, y: 0 })).toMatchObject({
      status: "refused",
      reason: "invalid-coords",
    });
    expect(await service.fetchTile({ z: "12", x: "../etc", y: "1" })).toMatchObject({
      status: "refused",
      reason: "invalid-coords",
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses redirects, non-raster payloads, and oversized tiles", async () => {
    const redirectService = createCanvasMapTileService({
      fetch: async () =>
        new Response(null, { status: 302, headers: { location: "https://example.invalid/x" } }),
    });
    expect(await redirectService.fetchTile({ z: 1, x: 0, y: 0 })).toMatchObject({
      status: "refused",
      reason: "redirect-refused",
    });

    const htmlService = createCanvasMapTileService({
      fetch: async () =>
        new Response("<svg xmlns='http://www.w3.org/2000/svg'></svg>", {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
    });
    expect(await htmlService.fetchTile({ z: 1, x: 0, y: 0 })).toMatchObject({
      status: "refused",
      reason: "invalid-media-type",
    });

    const hugeBytes = new Uint8Array(CANVAS_MAP_TILE_MAX_BYTES + 16);
    hugeBytes.set(VALID_PNG_BYTES, 0);
    const hugeService = createCanvasMapTileService({
      fetch: async () => new Response(hugeBytes, { status: 200 }),
    });
    expect(await hugeService.fetchTile({ z: 1, x: 0, y: 0 })).toMatchObject({
      status: "refused",
      reason: "too-large",
    });
  });

  it("rate-limits upstream fetches per minute and recovers after the window", async () => {
    let clock = 1_000;
    const service = createCanvasMapTileService({
      now: () => clock,
      fetch: async () => new Response(VALID_PNG_BYTES, { status: 200 }),
    });
    for (let i = 0; i < CANVAS_MAP_TILE_MAX_PER_MINUTE; i += 1) {
      const outcome = await service.fetchTile({ z: 10, x: i, y: 0 });
      expect(outcome.status).toBe("ready");
    }
    expect(
      await service.fetchTile({ z: 10, x: CANVAS_MAP_TILE_MAX_PER_MINUTE, y: 0 }),
    ).toMatchObject({
      status: "refused",
      reason: "rate-limited",
    });
    clock += 60_001;
    expect(
      await service.fetchTile({ z: 10, x: CANVAS_MAP_TILE_MAX_PER_MINUTE, y: 0 }),
    ).toMatchObject({
      status: "ready",
    });
  });
});
