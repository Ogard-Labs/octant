import type { AppBackgroundLandscape } from "@octant/contracts/theme";
import { ZEN_BUILTIN_BACKGROUNDS } from "@octant/contracts/zen";

export type BuiltinPicture = (typeof ZEN_BUILTIN_BACKGROUNDS)[number];

/** The landscapes, in the order their tiles stand. */
export const SCENERIES = [
  { id: "ridges", label: "Ridges" },
  { id: "dunes", label: "Dunes" },
  { id: "aurora", label: "Aurora" },
  { id: "fjord", label: "Fjord" },
  { id: "lighthouse", label: "Lighthouse" },
  { id: "undersea", label: "Undersea" },
  { id: "pines", label: "Pines" },
  { id: "snowfall", label: "Snowfall" },
  { id: "clouds", label: "Clouds" },
  { id: "orbit", label: "Orbit" },
  { id: "skyline", label: "Skyline" },
  { id: "signal", label: "Signal" },
] as const satisfies ReadonlyArray<{ id: AppBackgroundLandscape; label: string }>;

/** What is drawn in the theme's own colours, after the abstract pictures. */
export const FIELDS = [
  { id: "flowing", label: "Flowing" },
  { id: "burst", label: "Burst" },
  { id: "drift", label: "Drift" },
] as const;

export const ABSTRACT_PICTURES = ZEN_BUILTIN_BACKGROUNDS.filter(
  ({ group }) => group === "abstract",
);
export const PHOTOGRAPHS = ZEN_BUILTIN_BACKGROUNDS.filter(({ group }) => group === "photo");

/** What a picture a person adds may be, as the file picker and a hint say it. */
export const ADDED_PHOTO_TYPES = "image/png,image/jpeg,image/webp";

/** The name a person knows a photo by: its file's, without the ending. */
export function photoName(displayName: string): string {
  return displayName.replace(/\.[a-z0-9]{2,5}$/i, "") || displayName;
}
