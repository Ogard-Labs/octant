import { topTone } from "./groundLegibility";
import type { GroundPicture } from "./groundPrint";
import { landscapeSheet, litGrounds, type LandscapeLook } from "./landscape";
import { buildGlassMaterials, type GlassMaterialRecipe } from "./materials";
import type { AccentStylePreference } from "./themeTypes";
import type { GlassMaterial, LitGrounds, ThemeColors, ThemeScheme } from "./tokens";

/** What something stands on, and the theme's colours for that. */
export interface Grounds {
  readonly colors: ThemeColors;
  readonly materials: Record<GlassMaterial, GlassMaterialRecipe>;
  /** The landscape behind the app, or none: Increase Contrast turns it off. */
  readonly landscape: LandscapeLook | undefined;
  /**
   * The page from its top to its foot, and the sidebar. One tone each, unless a
   * landscape shines through them.
   */
  readonly sheet: ReadonlyArray<string>;
  readonly sidebarSheet: ReadonlyArray<string>;
  /** The paint for a cover at the top of the stage that passes for the background there. */
  readonly topTone: string;
}

/** What a theme's pages stand on. */
export interface PageGrounds extends Grounds {
  /** What a sheet, the message box and a card that asks stand on: no landscape shines through. */
  readonly own: Grounds;
}

/**
 * The grounds over the background there is. A landscape gives the page tones of
 * its own, so the colours are mixed twice: once for the page alone, which the
 * tones come from, and once for what the page then looks like.
 */
export function pageGrounds(input: {
  readonly chosen: Pick<LandscapeLook, "kind" | "cell"> | undefined;
  readonly background: GroundPicture;
  readonly accentStyle: AccentStylePreference;
  readonly reduceTransparency: boolean;
  readonly scheme: ThemeScheme;
  readonly paint: (lit?: LitGrounds) => ThemeColors;
}): PageGrounds {
  const { accentStyle, background, chosen, paint, scheme } = input;
  const bare = paint();
  const own: Grounds = {
    colors: bare,
    materials: buildGlassMaterials(bare, scheme),
    landscape: undefined,
    sheet: [bare.canvas],
    sidebarSheet: [bare.sidebar],
    topTone: topTone(background, bare, scheme),
  };
  if (chosen === undefined) return { ...own, own };
  const { cell, kind } = chosen;
  const look = { kind, cell, dark: scheme === "dark", grey: accentStyle === "mono" };
  const landscape = { ...look, page: bare.canvas };
  // With less see-through a sheet is the page alone, and the picture is left
  // where nothing is read.
  if (input.reduceTransparency) return { ...own, landscape, own };
  const sheet = landscapeSheet(landscape, bare.textTertiary);
  const sidebarSheet = landscapeSheet({ ...look, page: bare.sidebar }, bare.textTertiary);
  const colors = paint(litGrounds(sheet, sidebarSheet, bare.textStrong));
  return {
    colors,
    materials: buildGlassMaterials(colors, scheme),
    landscape,
    sheet,
    sidebarSheet,
    topTone: sheet[0] ?? colors.canvas,
    own,
  };
}
