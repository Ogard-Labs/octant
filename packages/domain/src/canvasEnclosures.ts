// The pictures, videos and fonts that an artifact shows and its own text only
// names. Each has one name that is the same on every computer, by which it is
// sent along with the artifact and found again there.
// docs/design/connect-artifact-library.md, "What an artifact shows", owns the
// rules.

import {
  canvasImageBlockAssets,
  type CanvasDefinition,
  type CanvasDesignAssetSource,
  type CanvasDesignFont,
  type VideoJobId,
} from "@octant/contracts";
import { normalizeGoogleFontFamily } from "./canvasDesignLayerPolicy";
import { canvasShareImageKey } from "./canvasSharePolicy";

export type CanvasEnclosure =
  | {
      readonly kind: "picture";
      readonly name: string;
      readonly source: CanvasDesignAssetSource;
    }
  /** A font that is a file of the Project. */
  | { readonly kind: "font-file"; readonly name: string; readonly path: string }
  /** Faces of a Google font. Each that is here has a name of its own, which begins with this. */
  | {
      readonly kind: "google-font";
      readonly name: string;
      readonly family: string;
      readonly weights: ReadonlyArray<number> | undefined;
      readonly italic: boolean;
    }
  | { readonly kind: "video"; readonly name: string; readonly jobId: VideoJobId };

export const canvasPictureName = (source: CanvasDesignAssetSource): string =>
  canvasShareImageKey(source);

export const canvasFontFileName = (path: string): string =>
  canvasShareImageKey({ kind: "project-file", path });

export const canvasVideoName = (jobId: string): string => `video:${jobId}`;

const googleFontName = (family: string): string => `google-font:${family.toLowerCase()}|`;

export interface CanvasFontFace {
  readonly weight: string;
  readonly style: "normal" | "italic";
}

export const canvasFontFaceName = (family: string, { style, weight }: CanvasFontFace): string =>
  `${googleFontName(family)}${weight}|${style}`;

/** Which face of the font a name is of, or nothing for any other name. */
export function canvasFontFaceOf(name: string, family: string): CanvasFontFace | undefined {
  const start = googleFontName(family);
  if (!name.startsWith(start)) return undefined;
  const [weight = "", style, ...rest] = name.slice(start.length).split("|");
  const isFace = /^\d{1,4}( \d{1,4})?$/.test(weight) && rest.length === 0;
  return isFace && (style === "normal" || style === "italic") ? { weight, style } : undefined;
}

/** What a font that names no weights is asked for. */
const USUAL_WEIGHTS: ReadonlyArray<number> = [400, 600, 700];

/** Whether a face is one of those that a Google font was declared with. */
export function isCanvasFontFaceOf(
  {
    italic,
    weights = USUAL_WEIGHTS,
  }: {
    readonly italic: boolean;
    readonly weights: ReadonlyArray<number> | undefined;
  },
  { style, weight }: CanvasFontFace,
): boolean {
  if (style === "italic" && !italic) return false;
  const [least = NaN, most = least] = weight.trim().split(/\s+/).map(Number);
  return weights.some((each) => least <= each && each <= most);
}

/** Whether a name is of a face that a Google font was declared with. */
export function isCanvasFontNameOf(
  font: Extract<CanvasEnclosure, { readonly kind: "google-font" }>,
  name: string,
): boolean {
  const face = canvasFontFaceOf(name, font.family);
  return face !== undefined && isCanvasFontFaceOf(font, face);
}

function fontOf({ family, source }: CanvasDesignFont): CanvasEnclosure | undefined {
  if (source.kind === "project-file") {
    return { kind: "font-file", name: canvasFontFileName(source.path), path: source.path };
  }
  const normalized = normalizeGoogleFontFamily(family);
  if (normalized === undefined) return undefined;
  const weights = [...new Set(source.weights)].sort((one, other) => one - other);
  return {
    kind: "google-font",
    name: `${googleFontName(normalized)}${weights.join(",")}${source.italic === true ? "|italic" : ""}`,
    family: normalized,
    weights: weights.length === 0 ? undefined : weights,
    italic: source.italic === true,
  };
}

/**
 * Everything that a version shows, each once: every picture and font that a
 * block or its design system declares, whether or not it is drawn just now,
 * and every video. What Octant brings itself is not among them.
 */
export function canvasEnclosures(
  definition: Pick<CanvasDefinition, "blocks" | "designSystem">,
): ReadonlyArray<CanvasEnclosure> {
  const found = new Map<string, CanvasEnclosure>();
  const add = (each: CanvasEnclosure | undefined) => {
    if (each !== undefined && !found.has(each.name)) found.set(each.name, each);
  };
  const addPictures = (assets: ReadonlyArray<{ readonly source: CanvasDesignAssetSource }>) => {
    for (const { source } of assets) {
      add({ kind: "picture", name: canvasPictureName(source), source });
    }
  };
  for (const block of definition.blocks) {
    if (block.kind === "image") addPictures(canvasImageBlockAssets(block));
    if (block.kind === "design") {
      addPictures(block.assets ?? []);
      for (const font of block.fonts ?? []) add(fontOf(font));
    }
    if (block.kind === "video") {
      const jobId = block.generatedVideoJobId;
      add({ kind: "video", name: canvasVideoName(String(jobId)), jobId });
    }
  }
  for (const font of definition.designSystem?.fonts ?? []) add(fontOf(font));
  return [...found.values()];
}

/** Tells of a name whether a version shows something by it. */
export function canvasShows(
  definition: Pick<CanvasDefinition, "blocks" | "designSystem">,
): (name: string) => boolean {
  const all = canvasEnclosures(definition);
  const names = new Set(all.map(({ name }) => name));
  const fonts = all.filter((each) => each.kind === "google-font");
  return (name) => names.has(name) || fonts.some((font) => isCanvasFontNameOf(font, name));
}
