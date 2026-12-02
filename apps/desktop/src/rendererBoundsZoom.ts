export interface RendererBoundsRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Convert a rectangle measured in renderer CSS pixels into window DIPs.
 *
 * Renderer `getBoundingClientRect()` coordinates shrink or grow with page zoom
 * (`⌘+` / `⌘-`), while Electron's `window.getContentBounds()` and
 * `WebContentsView.setBounds()` stay in unzoomed DIPs. Rounding both edges
 * rather than origin and size separately prevents a 1px overhang where a zoomed
 * pane meets the window edge.
 */
export function scaleRendererBoundsToDip(
  bounds: RendererBoundsRect,
  zoomFactor: number,
): RendererBoundsRect {
  if (!Number.isFinite(zoomFactor) || zoomFactor <= 0 || zoomFactor === 1) {
    return bounds;
  }
  if (bounds.width <= 0 || bounds.height <= 0) {
    return {
      x: Math.round(bounds.x * zoomFactor),
      y: Math.round(bounds.y * zoomFactor),
      width: Math.round(bounds.width * zoomFactor),
      height: Math.round(bounds.height * zoomFactor),
    };
  }
  const x = Math.round(bounds.x * zoomFactor);
  const y = Math.round(bounds.y * zoomFactor);
  const right = Math.round((bounds.x + bounds.width) * zoomFactor);
  const bottom = Math.round((bounds.y + bounds.height) * zoomFactor);
  return { x, y, width: right - x, height: bottom - y };
}
