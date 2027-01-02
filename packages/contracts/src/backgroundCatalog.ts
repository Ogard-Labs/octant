import { Schema } from "effect";

/** A place drawn in dots, in colours of its own: a thread stands at its foot. */
export const AppBackgroundLandscape = Schema.Literals([
  "ridges",
  "dunes",
  "aurora",
  "fjord",
  "lighthouse",
  "undersea",
  "pines",
  "clouds",
  "orbit",
  "skyline",
  "snowfall",
  "signal",
]);
export type AppBackgroundLandscape = typeof AppBackgroundLandscape.Type;

/** Stable ids for the first-party image catalog shared by Zen and the app ground. */
export const ZEN_BUILTIN_BACKGROUND_IDS = [
  "signal",
  "tide",
  "relief",
  "helix",
  "halo",
  "bloom",
  "soft-glow",
  "soft-graphite",
  "soft-sunset",
  "nordic-fjord-aurora",
  "lofoten-night",
  "aurora-crimson-ridge",
  "rain-black-valley",
  "spruce-wall-dusk",
  "weathered-ash-planks",
  "near-black-oak-planks",
  "warm-walnut-planks",
] as const;

/**
 * Fields of dots and dashes Octant no longer has, and the moving copies of them.
 * A row that names one still decodes, and Signal is drawn in its place.
 */
export const RETIRED_BUILTIN_BACKGROUND_IDS = [
  "perspective-dot-plane",
  "perspective-dot-plane-light",
  "waving-dot-field",
  "waving-dot-field-light",
  "curling-dash-wave",
  "curling-dash-wave-light",
  "perspective-dot-plane-animated",
  "perspective-dot-plane-light-animated",
  "waving-dot-field-animated",
  "waving-dot-field-light-animated",
  "curling-dash-wave-animated",
  "curling-dash-wave-light-animated",
] as const;

/**
 * Named in the Accept header by a reader of the theme that knows every name
 * above. Any other reader is given names it knows (`earlierBackground` in the
 * theme policy), since it refuses the whole theme over one it does not. The next
 * background gets a type of its own.
 */
export const LATER_BACKGROUNDS_MEDIA_TYPE = "application/vnd.octant.backgrounds-2+json";

export const ZenBuiltinBackgroundId = Schema.Literals([
  ...ZEN_BUILTIN_BACKGROUND_IDS,
  ...RETIRED_BUILTIN_BACKGROUND_IDS,
]);
export type ZenBuiltinBackgroundId = typeof ZenBuiltinBackgroundId.Type;
