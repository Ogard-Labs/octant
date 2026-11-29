/**
 * The frost a float draws under the desktop app's window Glass, as SVG filters
 * that `--octant-float-blur` names (`url(#octant-float-frost)`).
 *
 * The packaged window is transparent, so what lies behind a float in the page
 * is itself partly see-through. A plain `backdrop-filter: blur()` there frosts
 * that translucent backdrop and paints the result over it, and the sharp
 * content under the float showed through the blurred copy (reproduced
 * 2026-11-28). Each filter here lays the backdrop's blur over a solid flood of
 * the window colour first, so its output is opaque and nothing sharp, nor the
 * desktop, comes through. It then dims (dark) or lifts toward pale grey
 * (light) exactly as the browser's frost does: blur 40px, saturate 180%, then
 * brightness 0.45 in dark, contrast 0.5 and brightness 1.5 in light. That
 * dimming is what the float's 66% and 78% fills are scored against.
 */

const SVG = "http://www.w3.org/2000/svg";

/** Dark dims to 0.45; light is contrast(0.5) then brightness(1.5): 0.75x + 0.375. */
export const FLOAT_FROST_FILTERS = [
  { id: "octant-float-frost", slope: 0.45, intercept: 0 },
  { id: "octant-float-frost-light", slope: 0.75, intercept: 0.375 },
] as const;

/** The CSS blur radius, which is the SVG blur's standard deviation. */
export const FLOAT_FROST_BLUR_PX = 40;
export const FLOAT_FROST_SATURATE = 1.8;

function element(name: string, attributes: Readonly<Record<string, string>>): SVGElement {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

/** Adds the frost filters to the document once; floats find them by id. */
export function installFloatFrost(): void {
  if (document.getElementById(FLOAT_FROST_FILTERS[0].id) !== null) return;
  const svg = element("svg", {
    class: "octant-float-frost",
    "aria-hidden": "true",
    focusable: "false",
    width: "0",
    height: "0",
    // Out of the page's flow, so the filters never add a line below the app.
    style: "position: absolute; width: 0; height: 0; overflow: hidden",
  });
  for (const { id, slope, intercept } of FLOAT_FROST_FILTERS) {
    const filter = element("filter", {
      id,
      x: "0",
      y: "0",
      width: "100%",
      height: "100%",
      "color-interpolation-filters": "sRGB",
    });
    // The flood's colour is the window's, set in the stylesheet so a theme
    // change reaches it without touching the filter.
    filter.append(
      element("feFlood", { class: "octant-float-frost__ground", result: "ground" }),
      element("feGaussianBlur", {
        in: "SourceGraphic",
        stdDeviation: String(FLOAT_FROST_BLUR_PX),
        result: "frost",
      }),
    );
    const merge = element("feMerge", {});
    merge.append(element("feMergeNode", { in: "ground" }), element("feMergeNode", { in: "frost" }));
    const transfer = element("feComponentTransfer", {});
    for (const channel of ["feFuncR", "feFuncG", "feFuncB"]) {
      transfer.append(
        element(channel, { type: "linear", slope: String(slope), intercept: String(intercept) }),
      );
    }
    filter.append(
      merge,
      element("feColorMatrix", { type: "saturate", values: String(FLOAT_FROST_SATURATE) }),
      transfer,
    );
    svg.append(filter);
  }
  document.body.append(svg);
}
