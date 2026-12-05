import {
  CANVAS_DEFAULT_MAP_HEIGHT,
  CANVAS_MAX_MAP_LATITUDE,
  CANVAS_MAX_MAP_ZOOM,
  CANVAS_MIN_MAP_ZOOM,
  type CanvasMapCoordinate,
  type CanvasMapRouteStyle,
  type CanvasStatusTone,
} from "@octant/contracts/canvas";

/** Standard Web Mercator slippy-map tile edge in CSS pixels. */
export const CANVAS_MAP_TILE_SIZE = 256;
/** Padding around auto-fitted markers and route points so pins never clip at the edge. */
const FIT_PADDING_PX = 40;
/** Default zoom when a map names a single point and omits `zoom`. */
const SINGLE_POINT_DEFAULT_ZOOM = 13;
/** Default fallback center when a map has no points (should be refused by policy). */
const FALLBACK_CENTER: CanvasMapCoordinate = { lat: 0, lng: 0 };
const EARTH_RADIUS_KM = 6_371.0088;

export interface CanvasMapMarkerInput {
  readonly markerId: string;
  readonly label: string;
  readonly lat: number;
  readonly lng: number;
  readonly order?: number | undefined;
  readonly note?: string | undefined;
  readonly tone?: CanvasStatusTone | undefined;
  readonly category?: string | undefined;
}

export interface CanvasMapRouteInput {
  readonly routeId: string;
  readonly label?: string | undefined;
  readonly points?: ReadonlyArray<CanvasMapCoordinate> | undefined;
  readonly markerIds?: ReadonlyArray<string> | undefined;
  readonly style?: CanvasMapRouteStyle | undefined;
  readonly tone?: CanvasStatusTone | undefined;
  readonly distanceLabel?: string | undefined;
  readonly durationLabel?: string | undefined;
}

/** Loose shape shared by live `CanvasMapBlock` and sanitized share blocks. */
export interface CanvasMapLayoutInput {
  readonly title?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly center?: CanvasMapCoordinate | undefined;
  readonly zoom?: number | undefined;
  readonly markers: ReadonlyArray<CanvasMapMarkerInput>;
  readonly routes?: ReadonlyArray<CanvasMapRouteInput> | undefined;
  readonly height?: number | undefined;
}

export interface CanvasMapViewport {
  readonly centerLat: number;
  readonly centerLng: number;
  readonly zoom: number;
}

export interface CanvasMapTilePlacement {
  readonly z: number;
  readonly x: number;
  readonly y: number;
  readonly left: number;
  readonly top: number;
  readonly size: number;
}

export interface CanvasMapProjectedMarker extends CanvasMapMarkerInput {
  readonly x: number;
  readonly y: number;
  readonly inBounds: boolean;
}

export interface CanvasMapProjectedRoute {
  readonly routeId: string;
  readonly label?: string | undefined;
  readonly style: CanvasMapRouteStyle;
  readonly tone: CanvasStatusTone;
  readonly distanceLabel?: string | undefined;
  readonly durationLabel?: string | undefined;
  readonly computedDistanceKm: number;
  readonly coordinates: ReadonlyArray<CanvasMapCoordinate>;
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly midPoint?: { readonly x: number; readonly y: number } | undefined;
}

export interface CanvasMapGraticuleLine {
  readonly value: number;
  readonly position: number;
  readonly label: string;
}

export interface CanvasMapScaleBar {
  readonly widthPx: number;
  readonly label: string;
}

export interface CanvasMapLayout {
  readonly width: number;
  readonly height: number;
  readonly viewport: CanvasMapViewport;
  readonly tiles: ReadonlyArray<CanvasMapTilePlacement>;
  readonly graticule: {
    readonly latitudes: ReadonlyArray<CanvasMapGraticuleLine>;
    readonly longitudes: ReadonlyArray<CanvasMapGraticuleLine>;
  };
  readonly markers: ReadonlyArray<CanvasMapProjectedMarker>;
  readonly orderedStops: ReadonlyArray<CanvasMapProjectedMarker>;
  readonly routes: ReadonlyArray<CanvasMapProjectedRoute>;
  readonly scaleBar: CanvasMapScaleBar;
}

export function clampMapLatitude(lat: number): number {
  return Math.max(-CANVAS_MAX_MAP_LATITUDE, Math.min(CANVAS_MAX_MAP_LATITUDE, lat));
}

export function wrapMapLongitude(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && lng > 0 ? 180 : wrapped;
}

export function clampMapZoom(zoom: number): number {
  return Math.max(CANVAS_MIN_MAP_ZOOM, Math.min(CANVAS_MAX_MAP_ZOOM, zoom));
}

/** World pixel coordinates on a Web Mercator plane at the given zoom level. */
export function projectWebMercator(
  lat: number,
  lng: number,
  zoom: number,
): { readonly x: number; readonly y: number } {
  const clampedLat = clampMapLatitude(lat);
  const scale = CANVAS_MAP_TILE_SIZE * 2 ** zoom;
  const x = ((lng + 180) / 360) * scale;
  const latRad = (clampedLat * Math.PI) / 180;
  const sinLat = Math.sin(latRad);
  const mercN = Math.log((1 + sinLat) / (1 - sinLat)) / (2 * Math.PI);
  const y = (0.5 - mercN / 2) * scale;
  return { x, y };
}

/** Inverse Web Mercator projection from world pixel coordinates back to lat/lng. */
export function unprojectWebMercator(x: number, y: number, zoom: number): CanvasMapCoordinate {
  const scale = CANVAS_MAP_TILE_SIZE * 2 ** zoom;
  const lng = wrapMapLongitude((x / scale) * 360 - 180);
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = clampMapLatitude((180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))));
  return { lat, lng };
}

/** Great-circle distance between two coordinates in kilometres. */
export function haversineDistanceKm(a: CanvasMapCoordinate, b: CanvasMapCoordinate): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Resolves a route's coordinates from explicit `points` or its referenced `markerIds`. */
export function resolveMapRouteCoordinates(
  route: CanvasMapRouteInput,
  markersById: ReadonlyMap<string, CanvasMapMarkerInput>,
): ReadonlyArray<CanvasMapCoordinate> {
  if (route.points !== undefined && route.points.length >= 2) {
    return route.points;
  }
  if (route.markerIds !== undefined && route.markerIds.length >= 2) {
    const resolved: CanvasMapCoordinate[] = [];
    for (const markerId of route.markerIds) {
      const marker = markersById.get(markerId);
      if (marker !== undefined) {
        resolved.push({ lat: marker.lat, lng: marker.lng });
      }
    }
    return resolved;
  }
  return [];
}

function collectAllCoordinates(block: CanvasMapLayoutInput): ReadonlyArray<CanvasMapCoordinate> {
  const markersById = new Map(block.markers.map((marker) => [marker.markerId, marker]));
  const points: CanvasMapCoordinate[] = block.markers.map((marker) => ({
    lat: marker.lat,
    lng: marker.lng,
  }));
  for (const route of block.routes ?? []) {
    for (const point of resolveMapRouteCoordinates(route, markersById)) {
      points.push(point);
    }
  }
  return points;
}

/** Computes an initial viewport that fits every marker and route inside the box. */
export function fitCanvasMapViewport(
  block: CanvasMapLayoutInput,
  width: number,
  height: number,
): CanvasMapViewport {
  const safeWidth = Math.max(120, width);
  const safeHeight = Math.max(120, height);
  const points = collectAllCoordinates(block);

  if (block.center !== undefined && block.zoom !== undefined) {
    return {
      centerLat: clampMapLatitude(block.center.lat),
      centerLng: wrapMapLongitude(block.center.lng),
      zoom: clampMapZoom(block.zoom),
    };
  }

  if (points.length === 0) {
    const center = block.center ?? FALLBACK_CENTER;
    return {
      centerLat: clampMapLatitude(center.lat),
      centerLng: wrapMapLongitude(center.lng),
      zoom: clampMapZoom(block.zoom ?? 2),
    };
  }

  if (points.length === 1) {
    const only = points[0] ?? FALLBACK_CENTER;
    const center = block.center ?? only;
    return {
      centerLat: clampMapLatitude(center.lat),
      centerLng: wrapMapLongitude(center.lng),
      zoom: clampMapZoom(block.zoom ?? SINGLE_POINT_DEFAULT_ZOOM),
    };
  }

  // Project at zoom 0 to compute exact Web Mercator extents cleanly across latitudes.
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    const projected = projectWebMercator(point.lat, point.lng, 0);
    if (projected.x < minX) minX = projected.x;
    if (projected.x > maxX) maxX = projected.x;
    if (projected.y < minY) minY = projected.y;
    if (projected.y > maxY) maxY = projected.y;
  }

  const center = block.center ?? unprojectWebMercator((minX + maxX) / 2, (minY + maxY) / 2, 0);
  if (block.zoom !== undefined) {
    return {
      centerLat: clampMapLatitude(center.lat),
      centerLng: wrapMapLongitude(center.lng),
      zoom: clampMapZoom(block.zoom),
    };
  }

  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const usableWidth = Math.max(48, safeWidth - FIT_PADDING_PX * 2);
  const usableHeight = Math.max(48, safeHeight - FIT_PADDING_PX * 2);
  const zoomX = Math.log2(usableWidth / spanX);
  const zoomY = Math.log2(usableHeight / spanY);
  const fittedZoom = clampMapZoom(Math.floor(Math.min(zoomX, zoomY)));

  return {
    centerLat: clampMapLatitude(center.lat),
    centerLng: wrapMapLongitude(center.lng),
    zoom: fittedZoom,
  };
}

/** Computes the exact slippy-map tile grid needed to cover a viewport. */
export function computeVisibleMapTiles(
  viewport: CanvasMapViewport,
  width: number,
  height: number,
): ReadonlyArray<CanvasMapTilePlacement> {
  const tileZoom = Math.round(clampMapZoom(viewport.zoom));
  const tileCount = 2 ** tileZoom;
  const scaleFactor = 2 ** (viewport.zoom - tileZoom);
  const renderedTileSize = CANVAS_MAP_TILE_SIZE * scaleFactor;
  const centerWorld = projectWebMercator(viewport.centerLat, viewport.centerLng, viewport.zoom);
  const originX = centerWorld.x - width / 2;
  const originY = centerWorld.y - height / 2;

  const minTileX = Math.floor(originX / renderedTileSize);
  const maxTileX = Math.floor((originX + width) / renderedTileSize);
  const minTileY = Math.max(0, Math.floor(originY / renderedTileSize));
  const maxTileY = Math.min(tileCount - 1, Math.floor((originY + height) / renderedTileSize));

  const tiles: CanvasMapTilePlacement[] = [];
  for (let ty = minTileY; ty <= maxTileY; ty += 1) {
    for (let tx = minTileX; tx <= maxTileX; tx += 1) {
      const wrappedX = ((tx % tileCount) + tileCount) % tileCount;
      tiles.push({
        z: tileZoom,
        x: wrappedX,
        y: ty,
        left: tx * renderedTileSize - originX,
        top: ty * renderedTileSize - originY,
        size: renderedTileSize,
      });
    }
  }
  return tiles;
}

const NICE_GRATICULE_STEPS = [
  45, 30, 15, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001,
] as const;

function chooseGraticuleStep(spanDeg: number): number {
  const target = Math.max(spanDeg / 4, 0.001);
  for (let index = NICE_GRATICULE_STEPS.length - 1; index >= 0; index -= 1) {
    const candidate = NICE_GRATICULE_STEPS[index];
    if (candidate !== undefined && candidate >= target) return candidate;
  }
  return 45;
}

function formatDegree(
  value: number,
  positive: "N" | "E",
  negative: "S" | "W",
  step: number,
): string {
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  const abs = Math.abs(value).toFixed(decimals);
  if (Math.abs(value) < 1e-6) return `${abs}°`;
  return `${abs}°${value >= 0 ? positive : negative}`;
}

const NICE_SCALE_METERS = [
  10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000,
  1_000_000, 2_000_000, 5_000_000,
] as const;

/** Dynamic map scale bar calibrated to latitude and zoom. */
export function computeMapScaleBar(
  viewport: CanvasMapViewport,
  maxWidthPx = 110,
): CanvasMapScaleBar {
  const latRad = (clampMapLatitude(viewport.centerLat) * Math.PI) / 180;
  const metersPerPixel =
    (156_543.03392 * Math.max(0.05, Math.cos(latRad))) / 2 ** clampMapZoom(viewport.zoom);
  const maxMeters = metersPerPixel * maxWidthPx;
  let chosenMeters: number = NICE_SCALE_METERS[0];
  for (const candidate of NICE_SCALE_METERS) {
    if (candidate <= maxMeters) {
      chosenMeters = candidate;
    } else {
      break;
    }
  }
  const widthPx = Math.max(24, Math.min(maxWidthPx, Math.round(chosenMeters / metersPerPixel)));
  const label =
    chosenMeters >= 1_000 ? `${String(chosenMeters / 1_000)} km` : `${String(chosenMeters)} m`;
  return { widthPx, label };
}

/** Formats coordinates cleanly for accessible tables and marker tooltips. */
export function formatMapCoordinate(lat: number, lng: number): string {
  const latStr = `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? "N" : "S"}`;
  const lngStr = `${Math.abs(lng).toFixed(4)}°${lng >= 0 ? "E" : "W"}`;
  return `${latStr}, ${lngStr}`;
}

/** Deterministic map projection shared by the interactive renderer, static exports, and shares. */
export function layoutCanvasMap(
  block: CanvasMapLayoutInput,
  options?: {
    readonly width?: number;
    readonly height?: number;
    readonly viewport?: CanvasMapViewport;
  },
): CanvasMapLayout {
  const width = Math.max(200, Math.round(options?.width ?? 640));
  const height = Math.max(
    160,
    Math.round(options?.height ?? block.height ?? CANVAS_DEFAULT_MAP_HEIGHT),
  );
  const viewport = options?.viewport ?? fitCanvasMapViewport(block, width, height);
  const centerWorld = projectWebMercator(viewport.centerLat, viewport.centerLng, viewport.zoom);
  const originX = centerWorld.x - width / 2;
  const originY = centerWorld.y - height / 2;
  const worldSpan = CANVAS_MAP_TILE_SIZE * 2 ** viewport.zoom;

  const toScreen = (lat: number, lng: number): { readonly x: number; readonly y: number } => {
    const world = projectWebMercator(lat, lng, viewport.zoom);
    let dx = world.x - centerWorld.x;
    // Pick the shortest wrap across the antimeridian relative to the viewport center.
    if (dx > worldSpan / 2) dx -= worldSpan;
    if (dx < -worldSpan / 2) dx += worldSpan;
    return {
      x: Math.round((dx + width / 2) * 10) / 10,
      y: Math.round((world.y - originY) * 10) / 10,
    };
  };

  const markersById = new Map(block.markers.map((marker) => [marker.markerId, marker]));
  const markers: CanvasMapProjectedMarker[] = block.markers.map((marker) => {
    const point = toScreen(marker.lat, marker.lng);
    return {
      ...marker,
      x: point.x,
      y: point.y,
      inBounds: point.x >= -24 && point.x <= width + 24 && point.y >= -24 && point.y <= height + 24,
    };
  });

  const orderedStops = [...markers].sort((left, right) => {
    if (left.order !== undefined && right.order !== undefined && left.order !== right.order) {
      return left.order - right.order;
    }
    if (left.order !== undefined && right.order === undefined) return -1;
    if (left.order === undefined && right.order !== undefined) return 1;
    return 0;
  });

  const routes: CanvasMapProjectedRoute[] = (block.routes ?? []).map((route) => {
    const coordinates = resolveMapRouteCoordinates(route, markersById);
    const points = coordinates.map((coordinate) => toScreen(coordinate.lat, coordinate.lng));
    let totalKm = 0;
    for (let index = 1; index < coordinates.length; index += 1) {
      const prev = coordinates[index - 1];
      const next = coordinates[index];
      if (prev !== undefined && next !== undefined) {
        totalKm += haversineDistanceKm(prev, next);
      }
    }
    const midPoint = points.length > 0 ? points[Math.floor(points.length / 2)] : undefined;
    return {
      routeId: route.routeId,
      ...(route.label === undefined ? {} : { label: route.label }),
      style: route.style ?? "solid",
      tone: route.tone ?? "info",
      ...(route.distanceLabel === undefined ? {} : { distanceLabel: route.distanceLabel }),
      ...(route.durationLabel === undefined ? {} : { durationLabel: route.durationLabel }),
      computedDistanceKm: Math.round(totalKm * 10) / 10,
      coordinates,
      points,
      ...(midPoint === undefined ? {} : { midPoint }),
    };
  });

  // Compute readable lat/lng graticule lines for the offline backdrop.
  const topLeft = unprojectWebMercator(originX, originY, viewport.zoom);
  const bottomRight = unprojectWebMercator(originX + width, originY + height, viewport.zoom);
  const latSpan = Math.abs(topLeft.lat - bottomRight.lat);
  const lngSpan = Math.min(360, (width / worldSpan) * 360);
  const latStep = chooseGraticuleStep(latSpan);
  const lngStep = chooseGraticuleStep(lngSpan);

  const latitudes: CanvasMapGraticuleLine[] = [];
  const startLat = Math.ceil(Math.min(topLeft.lat, bottomRight.lat) / latStep) * latStep;
  const endLat = Math.max(topLeft.lat, bottomRight.lat);
  for (let lat = startLat; lat <= endLat + 1e-9 && latitudes.length < 12; lat += latStep) {
    const pos = toScreen(lat, viewport.centerLng).y;
    if (pos >= 12 && pos <= height - 12) {
      latitudes.push({
        value: lat,
        position: pos,
        label: formatDegree(lat, "N", "S", latStep),
      });
    }
  }

  const longitudes: CanvasMapGraticuleLine[] = [];
  const centerLngRaw = viewport.centerLng;
  const minLngUnwrapped = centerLngRaw - lngSpan / 2;
  const maxLngUnwrapped = centerLngRaw + lngSpan / 2;
  const startLng = Math.ceil(minLngUnwrapped / lngStep) * lngStep;
  for (
    let lng = startLng;
    lng <= maxLngUnwrapped + 1e-9 && longitudes.length < 12;
    lng += lngStep
  ) {
    const wrapped = wrapMapLongitude(lng);
    const pos = toScreen(viewport.centerLat, wrapped).x;
    if (pos >= 16 && pos <= width - 16) {
      longitudes.push({
        value: wrapped,
        position: pos,
        label: formatDegree(wrapped, "E", "W", lngStep),
      });
    }
  }

  return {
    width,
    height,
    viewport,
    tiles: computeVisibleMapTiles(viewport, width, height),
    graticule: { latitudes, longitudes },
    markers,
    orderedStops,
    routes,
    scaleBar: computeMapScaleBar(viewport),
  };
}
