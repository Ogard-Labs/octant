import {
  CANVAS_DEFAULT_MAP_HEIGHT,
  CANVAS_MAX_MAP_ZOOM,
  CANVAS_MIN_MAP_ZOOM,
  type CanvasMapBlock,
  type CanvasStatusTone,
} from "@octant/contracts/canvas";
import type { CanvasMapTileOutcome } from "@octant/client-runtime/canvas-client";
import {
  clampMapLatitude,
  fitCanvasMapViewport,
  formatMapCoordinate,
  layoutCanvasMap,
  projectWebMercator,
  unprojectWebMercator,
  wrapMapLongitude,
  type CanvasMapLayout,
  type CanvasMapProjectedMarker,
  type CanvasMapViewport,
} from "@octant/domain/canvas-map-layout";
import {
  CANVAS_MAP_TILE_ATTRIBUTION,
  CANVAS_MAP_TILE_MAX_CONCURRENT,
} from "@octant/domain/canvas-map-tile-policy";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Layers, X } from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import { BoardZoomControls } from "./BoardZoomControls";
import { useCanvasStill } from "./canvasStill";

/**
 * Host-owned opt-in map tile loader. Absent on previews, static shares, and
 * restricted remote clients, where maps stay strictly on their deterministic
 * offline vector projection.
 */
export interface CanvasMapTileRuntime {
  readonly loadTile: (input: {
    readonly z: number;
    readonly x: number;
    readonly y: number;
    readonly signal?: AbortSignal;
  }) => Promise<CanvasMapTileOutcome>;
}

const DEFAULT_STAGE_WIDTH = 640;
const MIN_STAGE_WIDTH = 240;
const MAX_LOCAL_TILE_URLS = 128;
const MAX_CONCURRENT_TILE_LOADS = Math.min(4, CANVAS_MAP_TILE_MAX_CONCURRENT);
const MAX_TILE_RETRIES = 2;
const TILE_RETRY_BASE_MS = 250;
const KEYBOARD_PAN_PX = 48;
/** How far up from the stage's bottom edge the scale and its margin reach. */
const SCALE_REACH_PX = 40;
/** The shortest bar the scale draws. */
const MIN_SCALE_BAR_PX = 24;

interface PendingTileLoad {
  readonly key: string;
  readonly z: number;
  readonly x: number;
  readonly y: number;
  readonly attempt: number;
}

function toneClass(tone: CanvasStatusTone | undefined): string {
  switch (tone) {
    case "success":
      return "success";
    case "warning":
      return "warning";
    case "danger":
      return "danger";
    case "neutral":
      return "neutral";
    case "info":
    default:
      return "info";
  }
}

function tileCacheKey(z: number, x: number, y: number): string {
  return `${String(z)}/${String(x)}/${String(y)}`;
}

/**
 * Where a coordinate's label may start beside the scale at the stage's bottom
 * left: past its margin and padding, its bar, and its words in the small mono
 * face, with a little room after them.
 */
function scaleEndPx(scaleBar: CanvasMapLayout["scaleBar"]): number {
  return 38 + Math.max(MIN_SCALE_BAR_PX, scaleBar.widthPx) + scaleBar.label.length * 8;
}

function clampZoom(zoom: number): number {
  return Math.max(CANVAS_MIN_MAP_ZOOM, Math.min(CANVAS_MAX_MAP_ZOOM, Math.round(zoom)));
}

function panViewportByPixels(
  viewport: CanvasMapViewport,
  dx: number,
  dy: number,
): CanvasMapViewport {
  const center = projectWebMercator(viewport.centerLat, viewport.centerLng, viewport.zoom);
  const moved = unprojectWebMercator(center.x - dx, center.y - dy, viewport.zoom);
  return {
    centerLat: clampMapLatitude(moved.lat),
    centerLng: wrapMapLongitude(moved.lng),
    zoom: viewport.zoom,
  };
}

export function MapBlock(props: {
  readonly block: CanvasMapBlock;
  readonly tileRuntime?: CanvasMapTileRuntime;
}) {
  const { block, tileRuntime } = props;
  // A still map (a slide) is drawn fitted to its stops: no zoom, tiles, or
  // fit controls, no pin or stop to select, no pan, and no data disclosure.
  const still = useCanvasStill();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageWidth, setStageWidth] = useState(DEFAULT_STAGE_WIDTH);
  const stageHeight = block.height ?? CANVAS_DEFAULT_MAP_HEIGHT;

  // Track responsive container width so projection, scale bar, and tiles fit the frame.
  useEffect(() => {
    const el = stageRef.current;
    if (el === null) return;
    const updateWidth = () => {
      const measured = Math.round(el.getBoundingClientRect().width);
      if (measured >= MIN_STAGE_WIDTH) {
        setStageWidth(measured);
      }
    };
    updateWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const blockFingerprint = useMemo(
    () =>
      JSON.stringify({
        center: block.center,
        zoom: block.zoom,
        markers: block.markers.map((m) => [m.markerId, m.lat, m.lng]),
        routes: (block.routes ?? []).map((r) => [r.routeId, r.markerIds, r.points]),
      }),
    [block.center, block.zoom, block.markers, block.routes],
  );

  const fittedViewport = useMemo(
    () => fitCanvasMapViewport(block, stageWidth, stageHeight),
    [block, stageWidth, stageHeight],
  );

  const [viewportOverride, setViewportOverride] = useState<
    { readonly fingerprint: string; readonly viewport: CanvasMapViewport } | undefined
  >(undefined);
  const activeViewport =
    viewportOverride !== undefined && viewportOverride.fingerprint === blockFingerprint
      ? viewportOverride.viewport
      : fittedViewport;

  const setViewport = useCallback(
    (updater: CanvasMapViewport | ((current: CanvasMapViewport) => CanvasMapViewport)) => {
      setViewportOverride((previous) => {
        const base =
          previous !== undefined && previous.fingerprint === blockFingerprint
            ? previous.viewport
            : fittedViewport;
        const next = typeof updater === "function" ? updater(base) : updater;
        return { fingerprint: blockFingerprint, viewport: next };
      });
    },
    [blockFingerprint, fittedViewport],
  );

  const [selectedMarkerId, setSelectedMarkerId] = useState<string | undefined>(undefined);
  const [tilesEnabled, setTilesEnabled] = useState(false);
  const [tileNotice, setTileNotice] = useState<string | undefined>(undefined);

  const tileUrlsRef = useRef<Map<string, string>>(new Map());
  const inFlightTilesRef = useRef<Map<string, AbortController>>(new Map());
  const pendingTilesRef = useRef<Array<PendingTileLoad>>([]);
  const retryTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const tileSessionRef = useRef<{
    generation: number;
    enabled: boolean;
    runtime: CanvasMapTileRuntime | undefined;
  }>({ generation: 0, enabled: false, runtime: undefined });
  const [, setTileRevision] = useState(0);

  const cancelAllTileLoads = useCallback(() => {
    tileSessionRef.current.generation += 1;
    pendingTilesRef.current = [];
    for (const controller of inFlightTilesRef.current.values()) {
      controller.abort();
    }
    inFlightTilesRef.current.clear();
    for (const timer of retryTimersRef.current.values()) {
      clearTimeout(timer);
    }
    retryTimersRef.current.clear();
  }, []);

  // Cancel active loads and revoke all blob URLs when unmounting so bitmaps never leak.
  useEffect(() => {
    const urls = tileUrlsRef.current;
    return () => {
      cancelAllTileLoads();
      for (const objectUrl of urls.values()) {
        if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
          URL.revokeObjectURL(objectUrl);
        }
      }
      urls.clear();
    };
  }, [cancelAllTileLoads]);

  const layout = useMemo(
    () =>
      layoutCanvasMap(block, {
        width: stageWidth,
        height: stageHeight,
        viewport: activeViewport,
      }),
    [block, stageWidth, stageHeight, activeViewport],
  );

  // Fetch visible tiles only while the person has explicitly enabled Map tiles.
  // Queue loads below the host's concurrency cap and keep overlapping in-flight
  // requests alive across pans/resizes so still-visible tiles are never dropped.
  useEffect(() => {
    if (!tilesEnabled || tileRuntime === undefined) {
      if (tileSessionRef.current.enabled || tileSessionRef.current.runtime !== undefined) {
        cancelAllTileLoads();
      }
      tileSessionRef.current.enabled = false;
      tileSessionRef.current.runtime = undefined;
      setTileNotice(undefined);
      return;
    }

    if (!tileSessionRef.current.enabled || tileSessionRef.current.runtime !== tileRuntime) {
      cancelAllTileLoads();
      tileSessionRef.current.enabled = true;
      tileSessionRef.current.runtime = tileRuntime;
      setTileNotice(undefined);
    }

    const generation = tileSessionRef.current.generation;
    const wantedKeys = new Set(layout.tiles.map((tile) => tileCacheKey(tile.z, tile.x, tile.y)));

    // Abort only requests that scrolled out of view; delete their keys immediately
    // so panning back before settlement can start a fresh request cleanly.
    for (const [key, controller] of inFlightTilesRef.current.entries()) {
      if (!wantedKeys.has(key)) {
        inFlightTilesRef.current.delete(key);
        controller.abort();
      }
    }
    for (const [key, timer] of retryTimersRef.current.entries()) {
      if (!wantedKeys.has(key)) {
        clearTimeout(timer);
        retryTimersRef.current.delete(key);
      }
    }

    const seenKeys = new Set<string>();
    const nextQueue: Array<PendingTileLoad> = [];
    for (const tile of layout.tiles) {
      const key = tileCacheKey(tile.z, tile.x, tile.y);
      if (
        seenKeys.has(key) ||
        tileUrlsRef.current.has(key) ||
        inFlightTilesRef.current.has(key) ||
        retryTimersRef.current.has(key)
      ) {
        continue;
      }
      seenKeys.add(key);
      nextQueue.push({ key, z: tile.z, x: tile.x, y: tile.y, attempt: 0 });
    }
    pendingTilesRef.current = nextQueue;

    const pump = () => {
      if (tileSessionRef.current.generation !== generation) return;
      while (inFlightTilesRef.current.size < MAX_CONCURRENT_TILE_LOADS) {
        const next = pendingTilesRef.current.shift();
        if (next === undefined) break;
        if (tileUrlsRef.current.has(next.key) || inFlightTilesRef.current.has(next.key)) {
          continue;
        }
        const controller = new AbortController();
        inFlightTilesRef.current.set(next.key, controller);
        void tileRuntime
          .loadTile({ z: next.z, x: next.x, y: next.y, signal: controller.signal })
          .then((outcome) => {
            if (inFlightTilesRef.current.get(next.key) === controller) {
              inFlightTilesRef.current.delete(next.key);
            }
            if (tileSessionRef.current.generation !== generation || controller.signal.aborted) {
              return;
            }
            if (outcome.kind === "unavailable") {
              if (outcome.retryable === true && next.attempt < MAX_TILE_RETRIES) {
                const existing = retryTimersRef.current.get(next.key);
                if (existing !== undefined) clearTimeout(existing);
                const delayMs = TILE_RETRY_BASE_MS * (next.attempt + 1);
                const timer = setTimeout(() => {
                  retryTimersRef.current.delete(next.key);
                  if (tileSessionRef.current.generation !== generation) return;
                  if (tileUrlsRef.current.has(next.key) || inFlightTilesRef.current.has(next.key)) {
                    return;
                  }
                  pendingTilesRef.current.push({ ...next, attempt: next.attempt + 1 });
                  pump();
                }, delayMs);
                retryTimersRef.current.set(next.key, timer);
              } else {
                setTileNotice(outcome.reason);
              }
              pump();
              return;
            }
            if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
              pump();
              return;
            }
            const objectUrl = URL.createObjectURL(outcome.blob);
            const map = tileUrlsRef.current;
            map.delete(next.key);
            map.set(next.key, objectUrl);
            while (map.size > MAX_LOCAL_TILE_URLS) {
              const oldestKey = map.keys().next().value;
              if (oldestKey === undefined) break;
              const oldestUrl = map.get(oldestKey);
              map.delete(oldestKey);
              if (oldestUrl !== undefined && typeof URL.revokeObjectURL === "function") {
                URL.revokeObjectURL(oldestUrl);
              }
            }
            setTileRevision((n) => n + 1);
            pump();
          })
          .catch(() => {
            if (inFlightTilesRef.current.get(next.key) === controller) {
              inFlightTilesRef.current.delete(next.key);
            }
            if (tileSessionRef.current.generation === generation && !controller.signal.aborted) {
              pump();
            }
          });
      }
    };

    pump();
  }, [tilesEnabled, tileRuntime, layout.tiles, cancelAllTileLoads]);

  // Pointer drag state for panning.
  const dragRef = useRef<
    | {
        readonly pointerId: number;
        readonly startX: number;
        readonly startY: number;
        readonly startViewport: CanvasMapViewport;
      }
    | undefined
  >(undefined);
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button") !== null) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startViewport: activeViewport,
    };
    setDragging(true);
    if (typeof event.currentTarget.setPointerCapture === "function") {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in tests may not register an active pointer id.
      }
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === undefined || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    setViewport(panViewportByPixels(drag.startViewport, dx, dy));
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === undefined || drag.pointerId !== event.pointerId) return;
    dragRef.current = undefined;
    setDragging(false);
    if (typeof event.currentTarget.releasePointerCapture === "function") {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if capture was not held.
      }
    }
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("button") !== null) return;
    const el = stageRef.current;
    if (el === null) return;
    const rect = el.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const clickY = event.clientY - rect.top;
    const nextZoom = clampZoom(activeViewport.zoom + 1);
    if (nextZoom === activeViewport.zoom) return;
    const centerWorld = projectWebMercator(
      activeViewport.centerLat,
      activeViewport.centerLng,
      activeViewport.zoom,
    );
    const clickedCoord = unprojectWebMercator(
      centerWorld.x + (clickX - stageWidth / 2),
      centerWorld.y + (clickY - stageHeight / 2),
      activeViewport.zoom,
    );
    setViewport({
      centerLat: clampMapLatitude(clickedCoord.lat),
      centerLng: wrapMapLongitude(clickedCoord.lng),
      zoom: nextZoom,
    });
  };

  const handleStageKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    switch (event.key) {
      case "ArrowUp":
        event.preventDefault();
        setViewport((v) => panViewportByPixels(v, 0, KEYBOARD_PAN_PX));
        break;
      case "ArrowDown":
        event.preventDefault();
        setViewport((v) => panViewportByPixels(v, 0, -KEYBOARD_PAN_PX));
        break;
      case "ArrowLeft":
        event.preventDefault();
        setViewport((v) => panViewportByPixels(v, KEYBOARD_PAN_PX, 0));
        break;
      case "ArrowRight":
        event.preventDefault();
        setViewport((v) => panViewportByPixels(v, -KEYBOARD_PAN_PX, 0));
        break;
      case "+":
      case "=":
        event.preventDefault();
        setViewport((v) => ({ ...v, zoom: clampZoom(v.zoom + 1) }));
        break;
      case "-":
      case "_":
        event.preventDefault();
        setViewport((v) => ({ ...v, zoom: clampZoom(v.zoom - 1) }));
        break;
      case "0":
        event.preventDefault();
        setViewportOverride(undefined);
        break;
      default:
        break;
    }
  };

  const selectAndFocusStop = (marker: CanvasMapProjectedMarker) => {
    setSelectedMarkerId((current) => (current === marker.markerId ? undefined : marker.markerId));
    setViewport((current) => ({
      centerLat: marker.lat,
      centerLng: marker.lng,
      zoom: Math.max(current.zoom, Math.min(CANVAS_MAX_MAP_ZOOM, 14)),
    }));
  };

  const selectedMarker = useMemo(
    () =>
      selectedMarkerId === undefined
        ? undefined
        : layout.markers.find((marker) => marker.markerId === selectedMarkerId),
    [layout.markers, selectedMarkerId],
  );

  const mapTitle = block.title ?? "Map";
  const showRasterTiles = tilesEnabled && tileRuntime !== undefined;

  return (
    <figure
      className="canvas-map"
      data-testid="canvas-map"
      data-tiles={showRasterTiles ? "on" : "off"}
    >
      <header className="canvas-map__header">
        <div className="canvas-map__titles">
          {block.title === undefined ? null : <h3 className="canvas-map__title">{block.title}</h3>}
          {block.subtitle === undefined ? null : (
            <p className="canvas-map__subtitle">{block.subtitle}</p>
          )}
        </div>
        {still ? null : (
          <div className="canvas-map__controls" role="toolbar" aria-label="Map controls">
            {tileRuntime === undefined ? null : (
              <OctantButton
                type="button"
                variant={tilesEnabled ? "secondary" : "ghost"}
                aria-pressed={tilesEnabled}
                data-testid="canvas-map-tiles-toggle"
                title="Load OpenStreetMap tiles through this computer"
                onClick={() => setTilesEnabled((current) => !current)}
              >
                <Layers aria-hidden="true" size={16} />
                <span>Map tiles</span>
              </OctantButton>
            )}
            <BoardZoomControls
              atMax={activeViewport.zoom >= CANVAS_MAX_MAP_ZOOM}
              atMin={activeViewport.zoom <= CANVAS_MIN_MAP_ZOOM}
              fitLabel="Fit map to stops"
              label="Map zoom"
              onFit={() => setViewportOverride(undefined)}
              onZoomIn={() => setViewport((v) => ({ ...v, zoom: clampZoom(v.zoom + 1) }))}
              onZoomOut={() => setViewport((v) => ({ ...v, zoom: clampZoom(v.zoom - 1) }))}
            />
          </div>
        )}
      </header>

      <div
        ref={stageRef}
        className={`canvas-map__stage${dragging ? " canvas-map__stage--dragging" : ""}`}
        style={{ height: `${String(stageHeight)}px` }}
        {...(still
          ? {}
          : {
              role: "region",
              "aria-label": `${mapTitle}, ${String(block.markers.length)} stops, zoom ${String(activeViewport.zoom)}. Arrow keys pan, plus and minus zoom, zero fits.`,
              tabIndex: 0,
              onPointerDown: handlePointerDown,
              onPointerMove: handlePointerMove,
              onPointerUp: endDrag,
              onPointerCancel: endDrag,
              onDoubleClick: handleDoubleClick,
              onKeyDown: handleStageKeyDown,
            })}
      >
        {showRasterTiles ? (
          <div className="canvas-map__tiles" aria-hidden="true">
            {layout.tiles.map((tile) => {
              const key = tileCacheKey(tile.z, tile.x, tile.y);
              const url = tileUrlsRef.current.get(key);
              if (url === undefined) return null;
              return (
                <img
                  key={key}
                  className="canvas-map__tile"
                  src={url}
                  alt=""
                  draggable={false}
                  style={{
                    left: `${String(tile.left)}px`,
                    top: `${String(tile.top)}px`,
                    width: `${String(tile.size)}px`,
                    height: `${String(tile.size)}px`,
                  }}
                />
              );
            })}
          </div>
        ) : null}

        <svg
          className={`canvas-map__svg${showRasterTiles ? " canvas-map__svg--over-tiles" : ""}`}
          viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
          width={layout.width}
          height={layout.height}
          aria-hidden="true"
        >
          {/* The scale stands over the bottom left corner: a line there keeps
              its place and leaves its label out rather than run under it. */}
          <g className="canvas-map__graticule">
            {layout.graticule.latitudes.map((lat) => (
              <g key={`lat-${String(lat.value)}`}>
                <line
                  className="canvas-map__grid-line"
                  x1={0}
                  y1={lat.position}
                  x2={layout.width}
                  y2={lat.position}
                />
                {lat.position > layout.height - SCALE_REACH_PX ? null : (
                  <text className="canvas-map__grid-label" x={6} y={Math.max(12, lat.position - 3)}>
                    {lat.label}
                  </text>
                )}
              </g>
            ))}
            {layout.graticule.longitudes.map((lng) => (
              <g key={`lng-${String(lng.value)}`}>
                <line
                  className="canvas-map__grid-line"
                  x1={lng.position}
                  y1={0}
                  x2={lng.position}
                  y2={layout.height}
                />
                {lng.position + 4 < scaleEndPx(layout.scaleBar) ? null : (
                  <text
                    className="canvas-map__grid-label"
                    x={Math.min(layout.width - 42, lng.position + 4)}
                    y={layout.height - 6}
                  >
                    {lng.label}
                  </text>
                )}
              </g>
            ))}
          </g>

          <g className="canvas-map__routes">
            {layout.routes.map((route) => {
              if (route.points.length < 2) return null;
              const points = route.points
                .map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
                .join(" ");
              return (
                <g key={route.routeId}>
                  <polyline
                    className="canvas-map__route-halo"
                    points={points}
                    strokeDasharray={route.style === "dashed" ? "6 4" : undefined}
                  />
                  <polyline
                    className={`canvas-map__route canvas-map__route--${toneClass(route.tone)}`}
                    points={points}
                    strokeDasharray={route.style === "dashed" ? "6 4" : undefined}
                  />
                </g>
              );
            })}
          </g>
        </svg>

        <div className="canvas-map__pins">
          {layout.markers.map((marker) => {
            if (!marker.inBounds) return null;
            const selected = marker.markerId === selectedMarkerId;
            const badge = (
              <span
                className={`canvas-map__pin-badge canvas-map__pin-badge--${toneClass(marker.tone)}${selected ? " canvas-map__pin-badge--selected" : ""}`}
              >
                {marker.order === undefined ? "•" : marker.order}
              </span>
            );
            if (still) {
              return (
                <span
                  aria-hidden="true"
                  className="canvas-map__pin canvas-map__pin--still"
                  key={marker.markerId}
                  style={{
                    left: `${marker.x.toFixed(1)}px`,
                    top: `${marker.y.toFixed(1)}px`,
                  }}
                >
                  {badge}
                </span>
              );
            }
            return (
              <OctantButton
                key={marker.markerId}
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={selected}
                aria-label={
                  marker.order === undefined
                    ? marker.label
                    : `Stop ${String(marker.order)}: ${marker.label}`
                }
                data-testid={`canvas-map-pin-${marker.markerId}`}
                className={`canvas-map__pin${selected ? " canvas-map__pin--selected" : ""}`}
                style={{
                  left: `${marker.x.toFixed(1)}px`,
                  top: `${marker.y.toFixed(1)}px`,
                }}
                onClick={() =>
                  setSelectedMarkerId((current) =>
                    current === marker.markerId ? undefined : marker.markerId,
                  )
                }
              >
                {badge}
              </OctantButton>
            );
          })}
        </div>

        {selectedMarker === undefined ? null : (
          <div className="canvas-map__callout" data-testid="canvas-map-callout">
            <div className="canvas-map__callout-head">
              <strong>
                {selectedMarker.order === undefined ? "" : `${String(selectedMarker.order)}. `}
                {selectedMarker.label}
              </strong>
              <OctantButton
                type="button"
                size="sm"
                variant="ghost"
                aria-label="Close stop detail"
                onClick={() => setSelectedMarkerId(undefined)}
              >
                <X aria-hidden="true" size={16} />
              </OctantButton>
            </div>
            {selectedMarker.category === undefined ? null : (
              <span className="canvas-map__callout-category">{selectedMarker.category}</span>
            )}
            {selectedMarker.note === undefined ? null : (
              <p className="canvas-map__callout-note">{selectedMarker.note}</p>
            )}
            <p className="canvas-map__callout-coords">
              {formatMapCoordinate(selectedMarker.lat, selectedMarker.lng)}
            </p>
          </div>
        )}

        <div className="canvas-map__scale" aria-hidden="true">
          <span
            className="canvas-map__scale-bar"
            style={{ width: `${String(Math.max(MIN_SCALE_BAR_PX, layout.scaleBar.widthPx))}px` }}
          />
          <span className="canvas-map__scale-label">{layout.scaleBar.label}</span>
        </div>

        {showRasterTiles ? (
          <div className="canvas-map__attribution" data-testid="canvas-map-attribution">
            {CANVAS_MAP_TILE_ATTRIBUTION}
          </div>
        ) : null}
      </div>

      {tileNotice === undefined ? null : (
        <p className="canvas-map__notice" role="status" data-testid="canvas-map-tile-notice">
          {tileNotice}
        </p>
      )}

      {layout.routes.length > 0 ? (
        <ul className="canvas-map__route-summary" aria-label="Routes">
          {layout.routes.map((route) => (
            <li
              key={route.routeId}
              className={`canvas-map__route-chip canvas-map__route-chip--${toneClass(route.tone)}`}
            >
              <span className="canvas-map__route-chip-dot" aria-hidden="true" />
              <span className="canvas-map__route-chip-label">{route.label ?? route.routeId}</span>
              <span className="canvas-map__route-chip-meta">
                {route.distanceLabel ?? `${route.computedDistanceKm.toFixed(1)} km`}
                {route.durationLabel === undefined ? "" : ` · ${route.durationLabel}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {layout.orderedStops.length > 0 ? (
        <ol className="canvas-map__stops" aria-label="Map stops">
          {layout.orderedStops.map((stop, index) => {
            const selected = stop.markerId === selectedMarkerId;
            const content = (
              <>
                <span
                  className={`canvas-map__stop-index canvas-map__stop-index--${toneClass(stop.tone)}`}
                  aria-hidden="true"
                >
                  {stop.order ?? index + 1}
                </span>
                <span className="canvas-map__stop-body">
                  <span className="canvas-map__stop-head">
                    <span className="canvas-map__stop-label">{stop.label}</span>
                    {stop.category === undefined ? null : (
                      <span className="canvas-map__stop-category">{stop.category}</span>
                    )}
                  </span>
                  {stop.note === undefined ? null : (
                    <span className="canvas-map__stop-note">{stop.note}</span>
                  )}
                </span>
              </>
            );
            return (
              <li
                key={stop.markerId}
                className={`canvas-map__stop${selected ? " canvas-map__stop--selected" : ""}`}
              >
                {still ? (
                  <span className="canvas-map__stop-button canvas-map__stop-button--still">
                    {content}
                  </span>
                ) : (
                  <OctantButton
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-pressed={selected}
                    data-testid={`canvas-map-stop-${stop.markerId}`}
                    className="canvas-map__stop-button"
                    onClick={() => selectAndFocusStop(stop)}
                  >
                    {content}
                  </OctantButton>
                )}
              </li>
            );
          })}
        </ol>
      ) : null}

      {still ? null : (
        <OctantCollapsible className="canvas-block__chart-data" summary="View map data">
          <div
            aria-label="Map data"
            className="canvas-block__chart-table"
            role="region"
            tabIndex={0}
          >
            <table aria-label="Map stops" className="ds-table">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Stop</th>
                  <th scope="col">Category</th>
                  <th scope="col">Coordinates</th>
                  <th scope="col">Note</th>
                </tr>
              </thead>
              <tbody>
                {layout.orderedStops.map((stop) => (
                  <tr key={stop.markerId}>
                    <td>{stop.order ?? ""}</td>
                    <th scope="row">{stop.label}</th>
                    <td>{stop.category ?? ""}</td>
                    <td>{formatMapCoordinate(stop.lat, stop.lng)}</td>
                    <td>{stop.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {layout.routes.length === 0 ? null : (
              <table aria-label="Map routes" className="ds-table">
                <thead>
                  <tr>
                    <th scope="col">Route</th>
                    <th scope="col">Distance</th>
                    <th scope="col">Duration</th>
                    <th scope="col">Points</th>
                  </tr>
                </thead>
                <tbody>
                  {layout.routes.map((route) => (
                    <tr key={route.routeId}>
                      <th scope="row">{route.label ?? route.routeId}</th>
                      <td>{route.distanceLabel ?? `${route.computedDistanceKm.toFixed(1)} km`}</td>
                      <td>{route.durationLabel ?? ""}</td>
                      <td>{route.coordinates.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </OctantCollapsible>
      )}
    </figure>
  );
}
