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
  "signal",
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

export type ZenBuiltinBackgroundId = (typeof ZEN_BUILTIN_BACKGROUND_IDS)[number];

export const ZenBuiltinBackgroundId = Schema.Literals(ZEN_BUILTIN_BACKGROUND_IDS);
