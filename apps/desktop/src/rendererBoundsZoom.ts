export interface RendererBoundsRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WindowContentSize {
  readonly width: number;
  readonly height: number;
}

/** Top window strip reserved for titlebar and traffic-light controls, in DIPs. */
export const RENDERER_SURFACE_TOP_INSET = 36;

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

/**
 * Scale a renderer CSS-pixel rectangle into validated window DIP bounds.
 *
 * Returns `undefined` when the raw CSS rectangle is invalid (including a top
 * edge inside the 36px inset) or when the resolved DIP rectangle falls outside
 * the owning window's content area below the 36-DIP inset.
 *
 * Two zoom-only adjustments keep valid full-bleed renderer panes working:
 * - When zoomed out (`zoomFactor < 1`), CSS coordinates already at or below the
 *   36px top inset scale below 36 DIPs; clamp the top edge back up to 36 DIPs
 *   and trim height by the same delta so native views never cover the titlebar.
 * - When zoomed in (`zoomFactor > 1`), Chromium's integer CSS viewport rounds
 *   up by up to 1 CSS pixel when the window size is not divisible by
 *   `zoomFactor`, pushing scaled right/bottom edges past the content area by up
 *   to `Math.ceil(zoomFactor)` DIPs; trim that rounding overshoot while still
 *   rejecting genuinely out-of-window bounds.
 */
export function resolveRendererBoundsInWindow(
  bounds: RendererBoundsRect,
  content: WindowContentSize,
  zoomFactor: number,
): RendererBoundsRect | undefined {
  if (
    ![bounds.x, bounds.y, bounds.width, bounds.height, content.width, content.height].every(
      Number.isFinite,
    )
  ) {
    return undefined;
  }
  if (
    bounds.x < 0 ||
    bounds.y < RENDERER_SURFACE_TOP_INSET ||
    bounds.width < 1 ||
    bounds.height < 1
  ) {
    return undefined;
  }
  const effectiveZoom = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
  const scaled = scaleRendererBoundsToDip(bounds, effectiveZoom);
  let { x, y, width, height } = scaled;
  if (effectiveZoom < 1 && y < RENDERER_SURFACE_TOP_INSET) {
    height -= RENDERER_SURFACE_TOP_INSET - y;
    y = RENDERER_SURFACE_TOP_INSET;
  }
  if (effectiveZoom > 1) {
    const roundingTolerance = Math.ceil(effectiveZoom);
    const rightOvershoot = x + width - content.width;
    if (rightOvershoot > 0 && rightOvershoot <= roundingTolerance) {
      width = content.width - x;
    }
    const bottomOvershoot = y + height - content.height;
    if (bottomOvershoot > 0 && bottomOvershoot <= roundingTolerance) {
      height = content.height - y;
    }
  }
  if (
    x < 0 ||
    y < RENDERER_SURFACE_TOP_INSET ||
    width < 1 ||
    height < 1 ||
    x + width > content.width ||
    y + height > content.height
  ) {
    return undefined;
  }
  return { x, y, width, height };
}
