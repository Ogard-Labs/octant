import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasDocument } from "../CanvasDocument";
import { canvasFixture } from "../test-fixtures";
import type { CanvasVideoRuntime } from "./GeneratedVideoBlock";

const clip = decodeCanvasBlock({
  blockId: "demo-clip",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "video",
  generatedVideoJobId: "11111111-1111-4111-8111-111111111111",
  alt: "Product walkthrough clip",
  caption: "Checkout prototype walkthrough",
});

function drawWith(runtime: CanvasVideoRuntime | undefined, block = clip) {
  return render(
    <CanvasDocument
      definition={{ ...canvasFixture, blocks: [block] }}
      {...(runtime === undefined ? {} : { videoRuntime: runtime })}
    />,
  );
}

describe("a video block that plays a generated clip", () => {
  afterEach(cleanup);

  it("asks the host for a ranged clip ticket and renders a non-autoplaying video player", async () => {
    const ticket = vi.fn<CanvasVideoRuntime["ticket"]>(async () => ({
      kind: "ready",
      url: "http://127.0.0.1:43123/api/video/clip?ticket=abc",
      expiresAt: "2026-11-28T16:00:00.000Z",
    }));
    drawWith({ ticket });
    expect(screen.getByText("Loading video")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Loading video")).toBeNull());
    const player = screen.getByLabelText("Product walkthrough clip");
    expect(player.tagName).toBe("VIDEO");
    expect(player).toHaveAttribute("src", "http://127.0.0.1:43123/api/video/clip?ticket=abc");
    expect(player).toHaveAttribute("controls");
    expect(player).not.toHaveAttribute("autoplay");
    expect(screen.getByText("Checkout prototype walkthrough")).toBeInTheDocument();
    expect(ticket).toHaveBeenCalledWith("demo-clip");
  });

  it("plays the clip once it has come from the person's other computer", async () => {
    vi.useFakeTimers();
    try {
      const url = "http://127.0.0.1:43123/api/video/clip?ticket=abc";
      const ticket = vi
        .fn<CanvasVideoRuntime["ticket"]>()
        .mockResolvedValueOnce({ kind: "unavailable", reason: "Not here yet.", onItsWay: true })
        .mockResolvedValue({ kind: "ready", url, expiresAt: "2026-11-28T16:00:00.000Z" });
      drawWith({ ticket });
      await act(async () => {});
      expect(screen.getByText("Video not here yet")).toBeInTheDocument();
      await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
      expect(screen.getByLabelText("Product walkthrough clip")).toHaveAttribute("src", url);
      // A clip that plays is never swapped for a new address.
      await act(async () => void (await vi.advanceTimersByTimeAsync(3_600_000)));
      expect(ticket).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("degrades to Video unavailable when the clip ticket is refused or no runtime exists", async () => {
    drawWith({
      ticket: async () => ({ kind: "unavailable", reason: "Video unavailable." }),
    });
    expect(await screen.findByText("Video unavailable")).toBeInTheDocument();
    cleanup();

    drawWith(undefined);
    expect(screen.getByText("Video unavailable")).toBeInTheDocument();
  });

  it("opens on its poster moment and plays from the beginning", async () => {
    const url = "http://127.0.0.1:43123/api/video/clip?ticket=abc";
    drawWith(
      { ticket: async () => ({ kind: "ready", url, expiresAt: "2026-11-28T16:00:00.000Z" }) },
      decodeCanvasBlock({
        blockId: "demo-clip",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "video",
        generatedVideoJobId: "11111111-1111-4111-8111-111111111111",
        alt: "Product walkthrough clip",
        posterAt: 8,
      }),
    );
    await waitFor(() => expect(screen.queryByText("Loading video")).toBeNull());
    const player = screen.getByLabelText("Product walkthrough clip") as HTMLVideoElement;
    // The address carries no moment, so playback is not moved with it.
    expect(player).toHaveAttribute("src", url);
    Object.defineProperty(player, "duration", { configurable: true, value: 30 });
    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBe(8);
    fireEvent.play(player);
    expect(player.currentTime).toBe(0);
    // Later plays leave the playhead where the person put it.
    player.currentTime = 12;
    fireEvent.play(player);
    expect(player.currentTime).toBe(12);
  });
});
