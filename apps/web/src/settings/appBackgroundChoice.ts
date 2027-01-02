import {
  DEFAULT_THEME_SETTINGS,
  type AppBackground,
  type AppBackgroundEffect,
  type AppBackgroundPercent,
  type AppBackgroundPrint,
  type AppBackgroundScene,
  type RememberedAppBackgrounds,
  type SidebarBackgroundId,
} from "@octant/contracts/theme";
import { getZenBuiltinBackground } from "@octant/contracts/zen";
import { INK_TONES, landscapeOf, type CurrentAppBackground } from "@octant/domain/theme-policy";
import type { BuiltinPicture } from "../theme/groundChoices";

/** Where a person looks for a background. */
export type BackgroundKind = "scenery" | "abstract" | "photo";

/** What a tile draws that is no picture and no photo. */
export type DrawnGround = Exclude<AppBackgroundScene, "picture"> | "flowing";

/** How a photo or a picture is printed, as a person chooses it. */
export type GroundEffect = Exclude<AppBackgroundEffect, "ascii"> | "two-tone";

type GroundKind = "builtin" | "photo" | "pixels" | "flowing";

/** A person's photo in the theme's ink, which is saved as a scene of the pixel ground. */
type TwoTonePhoto = Extract<CurrentAppBackground, { readonly kind: "pixels" }> & {
  readonly backgroundId: SidebarBackgroundId;
};

export function isTwoTonePhoto(background: CurrentAppBackground): background is TwoTonePhoto {
  return (
    background.kind === "pixels" &&
    background.scene === "picture" &&
    background.backgroundId !== undefined
  );
}

/** The tile that stands for the background in use, or undefined on a plain page. */
export function chosenTile(
  background: CurrentAppBackground,
): { readonly kind: BackgroundKind; readonly tile: string } | undefined {
  if (isTwoTonePhoto(background)) return { kind: "photo", tile: String(background.backgroundId) };
  switch (background.kind) {
    case "none":
    // A ground saved as the retired dot pattern draws nothing.
    case "theme":
      return undefined;
    case "builtin": {
      const { group, id } = getZenBuiltinBackground(background.presetId);
      return { kind: group, tile: id };
    }
    case "photo":
      return { kind: "photo", tile: String(background.backgroundId) };
    case "flowing":
      return { kind: "abstract", tile: "flowing" };
    case "pixels": {
      const landscape = landscapeOf(background.scene);
      if (landscape !== undefined) return { kind: "scenery", tile: landscape };
      // One saved before scenes existed draws Drift, and so does a photo that is gone.
      return { kind: "abstract", tile: background.scene === "burst" ? "burst" : "drift" };
    }
  }
}

/** Whether two backgrounds are the same tile, however each is printed. */
export function isSameTile(one: CurrentAppBackground, other: CurrentAppBackground): boolean {
  const [first, second] = [chosenTile(one), chosenTile(other)];
  return first?.kind === second?.kind && first?.tile === second?.tile;
}

/** How the ground in use is printed, how strongly, and whether it moves. */
function printOf(background: AppBackground): AppBackgroundPrint {
  return {
    ...(background.effect === undefined ? {} : { effect: background.effect }),
    effectCell: background.effectCell,
    effectTones: background.effectTones,
    ...(background.motion === undefined ? {} : { motion: background.motion }),
    ...(background.strength === undefined ? {} : { strength: background.strength }),
  };
}

/** Every stored dial travels with every kind, so a switch between a
 * built-in, a photo, and none never loses one or leaks kind-specific IDs. */
function carry(background: AppBackground) {
  return {
    patternEnabled: background.patternEnabled,
    patternOpacity: background.patternOpacity,
    patternSpeed: background.patternSpeed,
    patternIntensity: background.patternIntensity,
    photoDithered: background.photoDithered,
    photoOpacity: background.photoOpacity,
    scope: background.scope,
    coversSidebar: background.coversSidebar,
    ...printOf(background),
    ...(background.remembered === undefined ? {} : { remembered: background.remembered }),
    ...(background.scene === undefined ? {} : { scene: background.scene }),
  };
}

/**
 * The plain page in place of `background`, keeping its dials and which ground
 * it was. A page that is already plain keeps what it remembers.
 */
export function plainGround(background: CurrentAppBackground): AppBackground {
  const plain = { ...carry(background), kind: "none" } as const;
  switch (background.kind) {
    case "none":
      return background;
    case "theme":
      return plain;
    case "builtin":
      return { ...plain, previous: { kind: background.kind, presetId: background.presetId } };
    case "photo":
      return {
        ...plain,
        previous: { kind: background.kind, backgroundId: background.backgroundId },
      };
    case "pixels":
      return {
        ...plain,
        previous: {
          kind: background.kind,
          ...(background.backgroundId === undefined
            ? {}
            : { backgroundId: background.backgroundId }),
        },
      };
    case "flowing":
      return { ...plain, previous: { kind: background.kind } };
  }
}

/**
 * Every ground a row knows, as the person last had it: the ones they have left,
 * and the one in use, which on a plain page is the one it replaced.
 */
function knownGrounds(background: AppBackground): RememberedAppBackgrounds {
  const left = background.remembered;
  const ground = background.kind === "none" ? background.previous : background;
  const print = printOf(background);
  switch (ground?.kind) {
    case "builtin":
      return { ...left, builtin: { presetId: ground.presetId, print } };
    case "photo":
      return {
        ...left,
        // The photo the pixel ground keeps is the one last seen in two tones, so
        // a photo seen as it is since lets go of it.
        ...(left?.pixels === undefined ? {} : { pixels: { print: left.pixels.print } }),
        photo: { backgroundId: ground.backgroundId, print },
      };
    case "pixels":
      return {
        ...left,
        pixels: {
          ...(ground.backgroundId === undefined ? {} : { backgroundId: ground.backgroundId }),
          print,
        },
      };
    case "flowing":
      return { ...left, flowing: { print } };
    default:
      return { ...left };
  }
}

/**
 * The photo a person last had, in use or left for another ground. A photo shown
 * as it is lets go of the one in two tones, so that one is the later of two.
 */
export function lastPhoto(background: AppBackground): SidebarBackgroundId | undefined {
  const { photo, pixels } = knownGrounds(background);
  return pixels?.backgroundId ?? photo?.backgroundId;
}

/**
 * The dials `kind` takes over with: the print it was left with or, the first
 * time, the print in use. A first photo is shown as a picture of ours is instead,
 * whole and as it is: the stored dials say 42% and a dither, which is how a photo
 * saved before the effects existed is still drawn.
 */
function dialsFor(kind: GroundKind, background: AppBackground) {
  const { [kind]: own, ...others } = knownGrounds(background);
  const {
    effect: _effect,
    motion: _motion,
    strength: _strength,
    remembered: _remembered,
    ...rest
  } = carry(background);
  // How strongly a landscape is drawn is its own, not another ground's.
  const { strength: _landscapes, ...inUse } = printOf(background);
  const dials = {
    ...rest,
    ...(own?.print ?? inUse),
    ...(Object.keys(others).length === 0 ? {} : { remembered: others }),
  };
  // Another strength says a photo was shown before its print was remembered.
  const untouched = DEFAULT_THEME_SETTINGS.appBackground.photoOpacity;
  return own === undefined && kind === "photo" && dials.photoOpacity === untouched
    ? { ...dials, effect: "none" as const, photoOpacity: 100 as AppBackgroundPercent }
    : dials;
}

/** One of our own pictures, printed as the last one of them was. */
export function pictureGround(
  background: AppBackground,
  presetId: BuiltinPicture["id"],
): AppBackground {
  return { ...dialsFor("builtin", background), kind: "builtin", presetId };
}

/** The dials of a scene of the pixel ground, which takes bolder shades the first time it is in ink. */
function sceneDials(background: AppBackground, scene: AppBackgroundScene) {
  const dials = dialsFor("pixels", background);
  // The shades a landscape was saved with are not a choice: it draws in its own.
  const printedBefore =
    knownGrounds(background).pixels !== undefined && landscapeOf(background.scene) === undefined;
  const bolder =
    landscapeOf(scene) === undefined &&
    !printedBefore &&
    dials.effectTones === DEFAULT_THEME_SETTINGS.appBackground.effectTones;
  return { ...dials, ...(bolder ? { effectTones: INK_TONES } : {}) };
}

/** A landscape, a field in the theme's ink, or the flowing colour field. */
export function drawnGround(background: AppBackground, drawn: DrawnGround): AppBackground {
  if (drawn === "flowing") return { ...dialsFor("flowing", background), kind: "flowing" };
  const twoTone = knownGrounds(background).pixels?.backgroundId;
  return {
    ...sceneDials(background, drawn),
    kind: "pixels",
    scene: drawn,
    ...(twoTone === undefined ? {} : { backgroundId: twoTone }),
  };
}

const twoTonePhoto = (
  background: AppBackground,
  backgroundId: SidebarBackgroundId,
): AppBackground => ({
  ...sceneDials(background, "picture"),
  kind: "pixels",
  scene: "picture",
  backgroundId,
});

/**
 * One of a person's photos, as they last saw it: one left in two tones comes
 * back in them, and so does the next one while the photo in use has them.
 */
export function photoGround(
  background: CurrentAppBackground,
  backgroundId: SidebarBackgroundId,
): AppBackground {
  return isTwoTonePhoto(background) ||
    knownGrounds(background).pixels?.backgroundId === backgroundId
    ? twoTonePhoto(background, backgroundId)
    : { ...dialsFor("photo", background), kind: "photo", backgroundId };
}

/** The effect a picture or a photo shows, or how a field in the theme's ink is printed. */
export function groundEffect(background: CurrentAppBackground): GroundEffect {
  if (isTwoTonePhoto(background)) return "two-tone";
  return background.kind === "pixels" ? inkPrint(background) : printedEffect(background);
}

/** What is drawn in the theme's ink dithers unless it was told to pixelate. */
const inkPrint = ({ effect }: AppBackground) => (effect === "pixelate" ? "pixelate" : "dither");

/** A photo saved before the choice existed reads its dither switch. */
function printedEffect(background: AppBackground): Exclude<GroundEffect, "two-tone"> {
  if (background.effect === "ascii") return "dither";
  return (
    background.effect ??
    (background.kind === "photo" && background.photoDithered ? "dither" : "none")
  );
}

/**
 * The size and the shades the effect is drawn in. A photo dithered before the
 * effect choice existed prints at 2 px and 4 colours. Any change saves an explicit
 * effect, which retires that reading, so the values it stood for are saved with it.
 */
export function effectDials(
  background: CurrentAppBackground,
): Pick<AppBackgroundPrint, "effectCell" | "effectTones"> {
  return background.kind === "photo" && background.effect === undefined && background.photoDithered
    ? { effectCell: 2, effectTones: 4 }
    : { effectCell: background.effectCell, effectTones: background.effectTones };
}

/**
 * The ground in use with another effect. The size and the shades stay as they
 * are, so a print comes back as it was once another has been tried. Two tones
 * are a ground of their own in the saved theme, with dials of their own.
 */
export function withEffect(background: CurrentAppBackground, effect: GroundEffect): AppBackground {
  if (effect === "two-tone") {
    if (background.kind !== "photo") return background;
    // What an older photo's dither switch stood for is remembered with it.
    const asSeen = {
      ...background,
      ...effectDials(background),
      effect: printedEffect(background),
    };
    return twoTonePhoto(asSeen, background.backgroundId);
  }
  return isTwoTonePhoto(background)
    ? {
        ...dialsFor("photo", background),
        kind: "photo",
        backgroundId: background.backgroundId,
        effect,
      }
    : { ...background, ...effectDials(background), effect };
}

/** The ground in use with its effect's size or shades changed. */
export function withEffectDials(
  background: CurrentAppBackground,
  dials: Partial<Pick<AppBackgroundPrint, "effectCell" | "effectTones">>,
): AppBackground {
  const effect = groundEffect(background);
  return {
    ...background,
    ...effectDials(background),
    ...dials,
    effect: effect === "two-tone" ? inkPrint(background) : effect,
  };
}
