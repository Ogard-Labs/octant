import type { CanvasMapTileOutcome } from "@octant/client-runtime/canvas-client";
import { decodeCanvasBlock, type CanvasMapBlock } from "@octant/contracts/canvas";
import {
  CANVAS_MAP_TILE_ATTRIBUTION,
  CANVAS_MAP_TILE_MAX_CONCURRENT,
} from "@octant/domain/canvas-map-tile-policy";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MapBlock, type CanvasMapTileRuntime } from "./MapBlock";

const kyotoMap = decodeCanvasBlock({
  blockId: "kyoto-route",
  schemaVersion: 34,
  kind: "map",
  title: "Two days in Kyoto",
  subtitle: "Walking loop",
  markers: [
    {
      markerId: "fushimi",
      label: "Fushimi Inari Taisha",
      lat: 34.9671,
      lng: 135.7727,
      order: 1,
      category: "Shrine",
      note: "Start at 7:00 before the tour groups.",
      tone: "success",
    },
    {
      markerId: "kiyomizu",
      label: "Kiyomizu-dera",
      lat: 34.9949,
      lng: 135.785,
      order: 2,
      category: "Temple",
      note: "Walk down Sannenzaka afterwards.",
      tone: "info",
    },
  ],
  routes: [
    {
      routeId: "day-1",
      label: "East Kyoto walk",
      markerIds: ["fushimi", "kiyomizu"],
      style: "solid",
      tone: "success",
      distanceLabel: "4.2 km",
      durationLabel: "1h 10m",
    },
  ],
}) as CanvasMapBlock;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MapBlock", () => {
  it("renders an offline vector projection by default with zero tile fetches and exposes stops, routes, zoom, and data disclosure", async () => {
    const user = userEvent.setup();
    const loadTile = vi.fn();
    const runtime: CanvasMapTileRuntime = { loadTile };

    render(<MapBlock block={kyotoMap} tileRuntime={runtime} />);

    expect(screen.getByTestId("canvas-map")).toHaveAttribute("data-tiles", "off");
    expect(screen.getByText("Two days in Kyoto")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Routes" })).toHaveTextContent("East Kyoto walk");
    expect(screen.getByRole("list", { name: "Routes" })).toHaveTextContent("4.2 km · 1h 10m");
    expect(loadTile).not.toHaveBeenCalled();
    expect(screen.queryByTestId("canvas-map-attribution")).not.toBeInTheDocument();

    // The zoom is a tile level, so it is said in the map's own name and never
    // drawn beside the control.
    const map = screen.getByRole("region", { name: /zoom \d+\. Arrow keys pan/ });
    const zoomOf = () => Number(/zoom (\d+)/.exec(map.getAttribute("aria-label") ?? "")?.[1]);
    const initialZoom = zoomOf();
    const zoom = screen.getByRole("group", { name: "Map zoom" });
    expect(zoom).not.toHaveTextContent(/\d/);

    await user.click(within(zoom).getByRole("button", { name: "Zoom in" }));
    expect(zoomOf()).toBe(initialZoom + 1);

    await user.click(within(zoom).getByRole("button", { name: "Zoom out" }));
    expect(zoomOf()).toBe(initialZoom);
    expect(within(zoom).getByRole("button", { name: "Fit map to stops" })).toHaveTextContent("Fit");

    // Clicking a numbered stop selects its marker and displays the callout card with note & coordinates.
    await user.click(screen.getByTestId("canvas-map-stop-fushimi"));
    const callout = screen.getByTestId("canvas-map-callout");
    expect(callout).toHaveTextContent("Fushimi Inari Taisha");
    expect(callout).toHaveTextContent("Start at 7:00 before the tour groups.");
    expect(callout).toHaveTextContent("34.9671°N, 135.7727°E");

    // Accessible data disclosure carries both stops and routes tables.
    await user.click(screen.getByText("View map data"));
    expect(screen.getByRole("table", { name: "Map stops" })).toHaveTextContent("Kiyomizu-dera");
    expect(screen.getByRole("table", { name: "Map routes" })).toHaveTextContent("East Kyoto walk");
  });

  it("loads proxied tiles and shows attribution only after the person toggles Map tiles on", async () => {
    const user = userEvent.setup();
    const createObjectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tile-1");
    const revokeObjectUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const loadTile = vi.fn(async () => ({
      kind: "ready" as const,
      blob: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }),
    }));

    const view = render(<MapBlock block={kyotoMap} tileRuntime={{ loadTile }} />);
    expect(loadTile).not.toHaveBeenCalled();

    const toggle = screen.getByTestId("canvas-map-tiles-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("canvas-map")).toHaveAttribute("data-tiles", "on");
    expect(screen.getByTestId("canvas-map-attribution")).toHaveTextContent(
      CANVAS_MAP_TILE_ATTRIBUTION,
    );
    await waitFor(() => expect(loadTile).toHaveBeenCalled());
    await waitFor(() => expect(createObjectUrl).toHaveBeenCalled());

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("canvas-map-attribution")).not.toBeInTheDocument();

    view.unmount();
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:tile-1");
  });

  it("surfaces an unavailable tile notice without breaking the vector overlay and omits the toggle when tileRuntime is absent", async () => {
    const user = userEvent.setup();
    const loadTile = vi.fn(async () => ({
      kind: "unavailable" as const,
      reason: "Map tile rate limit reached.",
    }));

    const { rerender } = render(<MapBlock block={kyotoMap} tileRuntime={{ loadTile }} />);
    await user.click(screen.getByTestId("canvas-map-tiles-toggle"));
    expect(await screen.findByTestId("canvas-map-tile-notice")).toHaveTextContent(
      "Map tile rate limit reached.",
    );

    rerender(<MapBlock block={kyotoMap} />);
    expect(screen.queryByTestId("canvas-map-tiles-toggle")).not.toBeInTheDocument();
  });

  it("queues visible tiles below the host concurrency cap and retries transient rate-limit refusals", async () => {
    const user = userEvent.setup();
    const tallMap = decodeCanvasBlock({
      ...kyotoMap,
      blockId: "kyoto-tall",
      height: 640,
    }) as CanvasMapBlock;
    let urlCounter = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:tile-${String(++urlCounter)}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    let active = 0;
    let peakActive = 0;
    let retriedOnce = false;
    const requestedKeys = new Set<string>();
    const pendingResolvers: Array<() => void> = [];

    const loadTile = vi.fn<CanvasMapTileRuntime["loadTile"]>(({ z, x, y }) => {
      const key = `${String(z)}/${String(x)}/${String(y)}`;
      requestedKeys.add(key);
      active += 1;
      peakActive = Math.max(peakActive, active);
      return new Promise<CanvasMapTileOutcome>((resolve) => {
        pendingResolvers.push(() => {
          active -= 1;
          if (!retriedOnce) {
            retriedOnce = true;
            resolve({
              kind: "unavailable",
              reason: "Too many map tile requests in flight.",
              retryable: true,
            });
            return;
          }
          resolve({
            kind: "ready",
            blob: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }),
          });
        });
      });
    });

    render(<MapBlock block={tallMap} tileRuntime={{ loadTile }} />);
    await user.click(screen.getByTestId("canvas-map-tiles-toggle"));

    // Flush queued batches (including the scheduled retry) until every visible tile renders.
    const flushAll = async () => {
      for (let round = 0; round < 12; round += 1) {
        const batch = pendingResolvers.splice(0, pendingResolvers.length);
        if (batch.length > 0) {
          await act(async () => {
            for (const resolve of batch) resolve();
            await Promise.resolve();
          });
        } else {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 100));
          });
        }
      }
    };
    await flushAll();

    expect(requestedKeys.size).toBeGreaterThan(CANVAS_MAP_TILE_MAX_CONCURRENT);
    expect(peakActive).toBeLessThanOrEqual(4);
    expect(peakActive).toBeLessThan(CANVAS_MAP_TILE_MAX_CONCURRENT);
    expect(screen.queryByTestId("canvas-map-tile-notice")).not.toBeInTheDocument();
    await waitFor(() => {
      const renderedTiles = document.querySelectorAll("img.canvas-map__tile");
      expect(renderedTiles.length).toBe(requestedKeys.size);
    });
  });

  it("keeps overlapping in-flight tile requests alive when panning mid-load so no visible tiles go missing", async () => {
    const user = userEvent.setup();
    let urlCounter = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(
      () => `blob:pan-tile-${String(++urlCounter)}`,
    );
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const inflight = new Map<
      string,
      { readonly signal: AbortSignal | undefined; readonly resolve: () => void }
    >();
    const loadTile = vi.fn<CanvasMapTileRuntime["loadTile"]>(({ z, x, y, signal }) => {
      const key = `${String(z)}/${String(x)}/${String(y)}`;
      return new Promise<CanvasMapTileOutcome>((resolve) => {
        inflight.set(key, {
          signal,
          resolve: () => {
            if (signal?.aborted) {
              resolve({ kind: "unavailable", reason: "Aborted" });
              return;
            }
            resolve({
              kind: "ready",
              blob: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }),
            });
          },
        });
      });
    });

    render(<MapBlock block={kyotoMap} tileRuntime={{ loadTile }} />);
    await user.click(screen.getByTestId("canvas-map-tiles-toggle"));

    await waitFor(() => expect(inflight.size).toBeGreaterThan(0));
    const initialEntries = [...inflight.entries()];

    // Pan slightly while initial tiles are still pending; overlapping tiles must stay active.
    const stage = screen.getByRole("region", { name: /Two days in Kyoto/ });
    fireEvent.keyDown(stage, { key: "ArrowRight" });

    expect(initialEntries.some(([, entry]) => entry.signal?.aborted === false)).toBe(true);

    // Resolve every in-flight batch until all visible tiles for the panned viewport finish.
    for (let round = 0; round < 6; round += 1) {
      const batch = [...inflight.values()];
      inflight.clear();
      if (batch.length === 0) break;
      await act(async () => {
        for (const entry of batch) entry.resolve();
        await Promise.resolve();
      });
    }

    await waitFor(() => {
      const renderedTiles = document.querySelectorAll("img.canvas-map__tile");
      expect(renderedTiles.length).toBeGreaterThanOrEqual(initialEntries.length);
    });
  });

  it("leaves out a coordinate's label where the scale stands over it, and keeps its line", () => {
    const depots = decodeCanvasBlock({
      blockId: "depots",
      schemaVersion: 34,
      kind: "map",
      height: 180,
      markers: [
        { markerId: "north", label: "North depot", lat: 59.95, lng: 10.75 },
        { markerId: "south", label: "South depot", lat: 58.15, lng: 8 },
      ],
    }) as CanvasMapBlock;
    const { container } = render(<MapBlock block={depots} />);

    const lines = [...container.querySelectorAll(".canvas-map__grid-line")];
    const upright = lines.filter((line) => line.getAttribute("y1") === "0");
    const labels = [...container.querySelectorAll(".canvas-map__grid-label")];
    const along = labels.filter((label) => label.getAttribute("y") === "174");
    expect(along).toHaveLength(upright.length - 1);
    const scale = container.querySelector<HTMLElement>(".canvas-map__scale-bar");
    for (const label of along) {
      expect(Number(label.getAttribute("x"))).toBeGreaterThan(Number.parseInt(scale!.style.width));
    }
  });
});
