import { describe, expect, it } from "vitest";
import { kyotoRouteMapExample } from "./canvasMapExamples";
import {
  computeMapScaleBar,
  computeVisibleMapTiles,
  fitCanvasMapViewport,
  formatMapCoordinate,
  haversineDistanceKm,
  layoutCanvasMap,
  projectWebMercator,
  unprojectWebMercator,
} from "./canvasMapLayout";

describe("canvasMapLayout", () => {
  it("round-trips Web Mercator projection cleanly across latitudes and longitudes", () => {
    const sample = { lat: 35.0116, lng: 135.7681 };
    const projected = projectWebMercator(sample.lat, sample.lng, 12);
    const back = unprojectWebMercator(projected.x, projected.y, 12);
    expect(back.lat).toBeCloseTo(sample.lat, 5);
    expect(back.lng).toBeCloseTo(sample.lng, 5);
  });

  it("fits markers and routes inside the viewport and orders numbered stops deterministically", () => {
    const kyoto = kyotoRouteMapExample();
    const layout = layoutCanvasMap(kyoto, { width: 640, height: 320 });

    expect(layout.viewport.zoom).toBeGreaterThanOrEqual(10);
    expect(layout.viewport.zoom).toBeLessThanOrEqual(15);
    expect(layout.markers).toHaveLength(6);
    expect(layout.markers.every((marker) => marker.inBounds)).toBe(true);
    expect(layout.orderedStops.map((stop) => stop.order)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(layout.routes).toHaveLength(2);
    expect(layout.routes[0]?.points).toHaveLength(3);
    expect(layout.routes[0]?.computedDistanceKm).toBeGreaterThan(2);
    expect(layout.tiles.length).toBeGreaterThan(0);
    expect(layout.scaleBar.widthPx).toBeGreaterThanOrEqual(24);
    expect(layout.scaleBar.label).toMatch(/(m|km)$/);
  });

  it("respects explicit center and zoom when provided", () => {
    const kyoto = kyotoRouteMapExample();
    const fitted = fitCanvasMapViewport(
      { ...kyoto, center: { lat: 35.0, lng: 135.75 }, zoom: 14 },
      640,
      320,
    );
    expect(fitted).toEqual({ centerLat: 35.0, centerLng: 135.75, zoom: 14 });
  });

  it("computes wrapped slippy-map tile coordinates cleanly near the antimeridian", () => {
    const tiles = computeVisibleMapTiles({ centerLat: 0, centerLng: 179.5, zoom: 3 }, 512, 256);
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) {
      expect(tile.z).toBe(3);
      expect(tile.x).toBeGreaterThanOrEqual(0);
      expect(tile.x).toBeLessThan(8);
      expect(tile.y).toBeGreaterThanOrEqual(0);
      expect(tile.y).toBeLessThan(8);
    }
  });

  it("computes haversine distance, scale bar, and readable coordinate labels", () => {
    // Tokyo Station to Kyoto Station is roughly 365-375 km great-circle.
    const km = haversineDistanceKm(
      { lat: 35.6812, lng: 139.7671 },
      { lat: 34.9858, lng: 135.7588 },
    );
    expect(km).toBeGreaterThan(360);
    expect(km).toBeLessThan(380);
    expect(computeMapScaleBar({ centerLat: 35.0, centerLng: 135.75, zoom: 12 }).label).toMatch(
      /km$/,
    );
    expect(formatMapCoordinate(35.0116, 135.7681)).toBe("35.0116°N, 135.7681°E");
    expect(formatMapCoordinate(-33.8688, -151.2093)).toBe("33.8688°S, 151.2093°W");
  });
});
