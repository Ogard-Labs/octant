import { hexToOklch } from "./color";

/**
 * The six categorical chart series, in the fixed order a chart assigns them.
 *
 * Each hue is picked twice, once per mode, so it clears the 3:1 a graphical
 * mark needs (WCAG 1.4.11) against that mode's workspace. Blue comes first
 * and orange second because those two stay far apart for every kind of
 * colour vision, and most charts draw one or two series. No series is amber
 * or yellow: amber belongs to the warning tone, so a series never reads as a
 * warning (maintainer decision, 2026-12-22).
 *
 * The app's stylesheet restates these as `--oct-series-1..6`, and a contract
 * test holds the two equal. The export and the agent's preview read them from
 * here.
 */
export interface ChartSeriesHue {
  readonly name: string;
  readonly light: string;
  readonly dark: string;
}

export const CHART_SERIES_HUES: ReadonlyArray<ChartSeriesHue> = [
  { name: "blue", light: "#1e5fae", dark: "#74b0f3" },
  { name: "orange", light: "#b2511e", dark: "#ee8f63" },
  { name: "teal", light: "#0f6f68", dark: "#45c8bc" },
  { name: "rose", light: "#a8324a", dark: "#f4809a" },
  { name: "violet", light: "#5b4bb0", dark: "#ab98f2" },
  { name: "green", light: "#41761c", dark: "#93cb58" },
];

/** The six series colours for one mode, in series order. */
export function chartSeriesColors(mode: "light" | "dark"): ReadonlyArray<string> {
  return CHART_SERIES_HUES.map((hue) => hue[mode]);
}

/**
 * The amber and yellow band of the hue circle, in oklch degrees: the band the
 * app's warning tone sits in and a Project's mark never takes. Octant's own
 * chart palettes, the app's series, each bundled look's and the brand
 * fallback's, keep out of it. A person's own design system may still use it.
 */
export const CHART_SERIES_AMBER_BAND = { from: 50, to: 120 } as const;

/**
 * The least OKLab distance, times 100, between a series in one of Octant's
 * own chart palettes and that palette's warning tone. A warning tone can sit
 * just outside the amber band, and a series beside it there would still read
 * as a warning.
 */
export const CHART_SERIES_WARNING_DISTANCE = 7;

/**
 * Whether a colour reads as amber or yellow: a hue inside the band with
 * enough chroma to show it. A grey, black or white is never amber.
 */
export function readsAsAmber(color: string): boolean {
  const { c, h } = hexToOklch(color);
  return c >= 0.03 && h >= CHART_SERIES_AMBER_BAND.from && h <= CHART_SERIES_AMBER_BAND.to;
}
