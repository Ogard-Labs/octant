import { describe, expect, it } from "vitest";
import { BROWSER_ZOOM_LEVELS, nextBrowserZoom } from "./browserPageZoom";

describe("page zoom levels", () => {
  it("steps to the next larger and smaller level and stops at 25% and 500%", () => {
    expect(nextBrowserZoom(1, "in")).toBe(1.1);
    expect(nextBrowserZoom(1, "out")).toBe(0.9);
    expect(nextBrowserZoom(1.1, "out")).toBe(1);
    expect(nextBrowserZoom(1.5, "reset")).toBe(1);
    // A factor between levels moves to the neighbouring level, never past it.
    expect(nextBrowserZoom(1.2, "in")).toBe(1.25);
    expect(nextBrowserZoom(1.2, "out")).toBe(1.1);
    // Chromium reports a factor with rounding noise; it still counts as its level.
    expect(nextBrowserZoom(1.1000000001, "in")).toBe(1.25);
    expect(nextBrowserZoom(5, "in")).toBe(5);
    expect(nextBrowserZoom(0.25, "out")).toBe(0.25);
    expect(BROWSER_ZOOM_LEVELS[0]).toBe(0.25);
    expect(BROWSER_ZOOM_LEVELS.at(-1)).toBe(5);
  });
});
