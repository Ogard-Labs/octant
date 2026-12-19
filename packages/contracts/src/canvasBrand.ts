import { Schema } from "effect";
import { GuidString } from "./schemaPrimitives";

// A brand is a handful of named values (a palette, two font stacks, a radius,
// a spacing step), not a stylesheet.
export const CANVAS_MAX_DESIGN_BRAND_TOKENS = 32;
export const CANVAS_MAX_DESIGN_BRAND_VALUE_LENGTH = 128;

/**
 * A design's own brand: named values a frame reads when `theme` is `brand`.
 * A name is a kind and a slug (`color-primary`, `font-heading`, `radius-card`,
 * `space-gutter`). Colours, font families, and lengths are checked by the
 * domain policy against the frame token safety rules, so a value can never end
 * a declaration or load anything. A Project's brand kit has the same shape, so
 * one rule validates both. It lives apart from the Canvas contract because a
 * Project record holds a kit and the Canvas contract already names Projects.
 */
export const CANVAS_DESIGN_BRAND_TOKEN_KINDS = ["color", "font", "radius", "space"] as const;
export type CanvasDesignBrandTokenKind = (typeof CANVAS_DESIGN_BRAND_TOKEN_KINDS)[number];
export const CanvasDesignBrandTokenName = Schema.String.check(
  Schema.isPattern(/^(?:color|font|radius|space)-[a-z0-9][a-z0-9-]{0,31}$/),
);
export const CanvasDesignBrand = Schema.Record(
  CanvasDesignBrandTokenName,
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(CANVAS_MAX_DESIGN_BRAND_VALUE_LENGTH),
  ),
).check(
  Schema.makeFilter((brand) => Object.keys(brand).length <= CANVAS_MAX_DESIGN_BRAND_TOKENS, {
    message: `A brand holds at most ${String(CANVAS_MAX_DESIGN_BRAND_TOKENS)} tokens.`,
  }),
);
export type CanvasDesignBrand = typeof CanvasDesignBrand.Type;

/**
 * The faces Octant installs itself, which a brand's `font-*` tokens may name
 * from Canvas schema version 35 on. Each is drawn from the app's own files,
 * so naming one loads nothing from elsewhere.
 */
export const CANVAS_BRAND_BUNDLED_FACES = [
  "fraunces",
  "plus jakarta sans",
  "geist",
  "geist mono",
] as const;

/** The two values a brand's `color-scheme` token may take. */
export const CANVAS_BRAND_SCHEMES = ["light", "dark"] as const;
export type CanvasBrandScheme = (typeof CANVAS_BRAND_SCHEMES)[number];

/** Octant's looks, by id. Their tokens live in the domain package. */
export const CANVAS_LOOK_IDS = [
  "quiet",
  "editorial",
  "keynote",
  "technical",
  "studio",
  "high-contrast",
] as const;
export type CanvasLookId = (typeof CANVAS_LOOK_IDS)[number];

/** A look and the scheme to wear it in, as a person or an agent chooses one. */
export const CanvasLookChoice = Schema.Struct({
  look: Schema.Literals(CANVAS_LOOK_IDS),
  scheme: Schema.Literals(CANVAS_BRAND_SCHEMES),
});
export type CanvasLookChoice = typeof CanvasLookChoice.Type;

/** A look the person saved to the host's library, by id. */
export const CanvasLibraryLookId = GuidString.pipe(Schema.brand("CanvasLibraryLookId"));
export type CanvasLibraryLookId = typeof CanvasLibraryLookId.Type;

/** One of the person's saved looks, as the Look menu chooses it. */
export const CanvasSavedLookChoice = Schema.Struct({ savedLook: CanvasLibraryLookId });
export type CanvasSavedLookChoice = typeof CanvasSavedLookChoice.Type;

/**
 * The scheme a brand names, or undefined for a brand that names none. A brand
 * that names its scheme is a complete look: it draws on a base for that
 * scheme, and typed blocks take every role it sets. A brand that names none
 * draws exactly as brands did before looks. Reads a loose shape, so the
 * version check asks the same question of a document that did not decode.
 */
export function canvasBrandScheme(brand: unknown): CanvasBrandScheme | undefined {
  if (typeof brand !== "object" || brand === null) return undefined;
  const value = (brand as Record<string, unknown>)["color-scheme"];
  if (typeof value !== "string") return undefined;
  const scheme = value.trim().toLowerCase();
  return scheme === "light" || scheme === "dark" ? scheme : undefined;
}

/**
 * Whether a brand uses what looks added at Canvas schema version 35: a named
 * scheme, or a `font-*` token naming one of the bundled faces.
 */
export function canvasBrandUsesLookFields(brand: unknown): boolean {
  if (canvasBrandScheme(brand) !== undefined) return true;
  if (typeof brand !== "object" || brand === null) return false;
  return Object.entries(brand as Record<string, unknown>).some(
    ([name, value]) =>
      name.startsWith("font-") &&
      typeof value === "string" &&
      value
        .split(",")
        .some((family) =>
          (CANVAS_BRAND_BUNDLED_FACES as ReadonlyArray<string>).includes(
            family.trim().toLowerCase(),
          ),
        ),
  );
}
