import {
  DEFAULT_THEME_SETTINGS,
  type AppBackground,
  type AppBackgroundCharacterPattern,
  type AppBackgroundEffect,
  type AppBackgroundPercent,
  type AppBackgroundPrint,
  type AppBackgroundScene,
  type RememberedAppBackgrounds,
  type SidebarBackgroundMetadata,
} from "@octant/contracts/theme";
import { ZEN_BUILTIN_BACKGROUNDS } from "@octant/contracts/zen";
import { ASCII_MIN_CELL, asciiCellFor } from "@octant/domain/ascii-print";
import {
  DEFAULT_CHARACTER_LEVEL,
  DEFAULT_CHARACTER_SET,
  cleanCharacterSet,
  resolveAppBackground,
} from "@octant/domain/theme-policy";
import { Check, Image as ImageIcon, X } from "../ui/icons";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SettingRow, SettingsFold, SettingsSection } from "./primitives";
import { SliderField } from "./SliderField";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { AppBackdrop, type BackgroundImageFetcher } from "../theme/AppBackdrop";
import { useLightScheme } from "../theme/useLightScheme";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";

/** The host's shared background image library, read through the window's authority. */
export interface BackgroundImageLibrary {
  readonly list: () => Promise<ReadonlyArray<SidebarBackgroundMetadata>>;
  readonly upload: (file: File) => Promise<SidebarBackgroundMetadata>;
  readonly fetch: (backgroundId: string) => Promise<Blob>;
  /** Absent when the host cannot delete a photo; the gallery then offers no Remove. */
  readonly remove?: (backgroundId: string) => Promise<void>;
}

export interface AppBackgroundSettingsProps {
  readonly background: AppBackground;
  /** Increased contrast hides the ground; the row says so instead of pretending. */
  readonly increasedContrast?: boolean;
  /** A deep link landed on this setting; the first control takes focus. */
  readonly focused?: boolean;
  readonly library?: BackgroundImageLibrary | undefined;
  /** The window as the choices leave it, under the tiles that change it most. */
  readonly preview?: ReactNode;
  readonly onChange: (next: AppBackground) => void;
  /**
   * Shows a change without saving it. The character controls preview each
   * keystroke or slider tick through it and save once with `onChange` when the
   * person lets go. Absent, they save each change as it happens.
   */
  readonly onPreview?: (next: AppBackground) => void;
}

type Choice = "builtin" | "photo" | "characters" | "pixels" | "flowing" | "none";
type GroundKind = Exclude<Choice, "none">;

/** A ground saved as the retired dot pattern draws nothing, and says so. */
function choiceFor(kind: AppBackground["kind"]): Choice {
  return kind === "theme" ? "none" : kind;
}

const ACCEPTED_TYPES = "image/png,image/jpeg,image/webp";
const PHOTO_ADDED = "Photo added.";
const PHOTO_REMOVED = "Photo removed.";
const LIMITS = "PNG, JPEG or WebP, up to 8 MB and 4096×4096.";

/** Every ground there is, in the order the tiles stand. */
const SOURCES = [
  { id: "none", label: "None" },
  { id: "builtin", label: "Pictures" },
  { id: "photo", label: "Your photo" },
  { id: "pixels", label: "Pixels" },
  { id: "characters", label: "ASCII" },
  { id: "flowing", label: "Flowing" },
] as const satisfies ReadonlyArray<{ id: Choice; label: string }>;

type BuiltinPresetId = (typeof ZEN_BUILTIN_BACKGROUNDS)[number]["id"];

const FIRST_PICTURE: BuiltinPresetId = ZEN_BUILTIN_BACKGROUNDS[0].id;

const NO_PHOTO: BackgroundImageFetcher = () =>
  Promise.reject(new Error("No photo library is available."));

const CATALOG_GROUPS = ["gradient", "landscape", "forest", "wood", "abstract"] as const;

const GROUP_TITLES: Readonly<Record<(typeof CATALOG_GROUPS)[number], string>> = {
  gradient: "Gradient",
  landscape: "Landscape",
  forest: "Forest",
  wood: "Wood",
  abstract: "Abstract",
};

/**
 * The badge under a tile is the one place a background says it moves, so a
 * title that already ends in "animated" drops it rather than saying it twice
 * ("Waving dots animated" beside a badge reading Animated).
 */
function presetName(title: string): string {
  return title.replace(/\s+animated$/i, "");
}

/** How the ground in use is printed and whether it moves. */
function printOf(background: AppBackground): AppBackgroundPrint {
  return {
    ...(background.effect === undefined ? {} : { effect: background.effect }),
    effectCell: background.effectCell,
    effectTones: background.effectTones,
    ...(background.motion === undefined ? {} : { motion: background.motion }),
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
    ...(background.characterSet === undefined ? {} : { characterSet: background.characterSet }),
    ...(background.characterDensity === undefined
      ? {}
      : { characterDensity: background.characterDensity }),
    ...(background.characterSpeed === undefined
      ? {}
      : { characterSpeed: background.characterSpeed }),
    ...(background.characterPattern === undefined
      ? {}
      : { characterPattern: background.characterPattern }),
  };
}

/**
 * The plain page in place of `background`, keeping its dials and which ground
 * it was, so choosing that source again brings it back. A page that is already
 * plain keeps what it remembers.
 */
function plainAppBackground(background: AppBackground): AppBackground {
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
    case "characters":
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
      return { ...left, photo: { backgroundId: ground.backgroundId, print } };
    case "pixels":
      return {
        ...left,
        pixels: {
          ...(ground.backgroundId === undefined ? {} : { backgroundId: ground.backgroundId }),
          print,
        },
      };
    case "characters":
      return { ...left, characters: { print } };
    case "flowing":
      return { ...left, flowing: { print } };
    default:
      return { ...left };
  }
}

/** The photo a ground cannot be drawn without. */
function requiredPhotoId(background: AppBackground): string | undefined {
  if (background.kind === "photo") return String(background.backgroundId);
  return background.kind === "pixels" &&
    background.scene === "picture" &&
    background.backgroundId !== undefined
    ? String(background.backgroundId)
    : undefined;
}

/** Ready-made sets for the character field; the first is what it draws by default. */
const STARTER_SETS = [
  { id: "letters", label: "Letters and digits", characters: DEFAULT_CHARACTER_SET },
  { id: "binary", label: "Binary", characters: "01" },
  { id: "dots", label: "Dots", characters: "·•●" },
  { id: "shades", label: "Shades", characters: "░▒▓█" },
  { id: "lines", label: "Lines", characters: "─│┼╱╲" },
] as const;

/** What the character field draws; all in turn is what it did before the choice. */
const CHARACTER_PATTERNS = [
  { id: "cycle", label: "All in turn" },
  { id: "blotches", label: "Blotches" },
  { id: "currents", label: "Currents" },
  { id: "rings", label: "Rings" },
] as const satisfies ReadonlyArray<{ id: AppBackgroundCharacterPattern; label: string }>;

const CHARACTERS_HINT = "The field draws only these, up to 64 characters.";
// Shorter than the hint, so swapping one for the other never wraps the row.
const REFUSED_CHARACTERS = "Emoji and spaces are left out.";

/** What the pixel ground can draw; a row saved before scenes existed shows Drift. */
const SCENES = [
  { id: "ridges", label: "Ridges" },
  { id: "burst", label: "Burst" },
  { id: "drift", label: "Drift" },
  { id: "picture", label: "Your picture" },
] as const satisfies ReadonlyArray<{ id: AppBackgroundScene; label: string }>;

/** A fresh pixel ground opens on Ridges at the bolder four shades the scenes are drawn for. */
const FIELD_TONES = 4;

/** The effect a row shows: a photo saved before the choice existed reads its dither switch. */
function currentEffect(background: AppBackground): AppBackgroundEffect {
  if (background.effect !== undefined) return background.effect;
  return background.kind === "photo" && background.photoDithered ? "dither" : "none";
}

/**
 * The dials `kind` takes over with: the print it was left with or, the first
 * time, the print in use. A first photo is shown as a picture of ours is instead,
 * whole and as it is: the stored dials say 42% and a dither, which is how a photo
 * saved before the effects existed is still drawn.
 */
function dialsFor(kind: GroundKind, background: AppBackground) {
  const { [kind]: own, ...others } = knownGrounds(background);
  const { effect: _effect, motion: _motion, remembered: _remembered, ...rest } = carry(background);
  const dials = {
    ...rest,
    ...(own?.print ?? printOf(background)),
    ...(Object.keys(others).length === 0 ? {} : { remembered: others }),
  };
  if (own !== undefined) return dials;
  const untouched = DEFAULT_THEME_SETTINGS.appBackground;
  // Another strength says a photo was shown before its print was remembered.
  if (kind === "photo" && dials.photoOpacity === untouched.photoOpacity) {
    return { ...dials, effect: "none" as const, photoOpacity: 100 as AppBackgroundPercent };
  }
  if (kind === "pixels") {
    return {
      ...dials,
      scene: dials.scene ?? ("ridges" as const),
      effectTones: dials.effectTones === untouched.effectTones ? FIELD_TONES : dials.effectTones,
    };
  }
  return dials;
}

/**
 * The ground a tile draws, which is the one choosing it brings: as the person
 * last had it, or as it starts. Undefined for a photo until there is one.
 */
function groundFor(kind: GroundKind, background: AppBackground): AppBackground | undefined {
  const dials = dialsFor(kind, background);
  const { builtin, photo, pixels } = knownGrounds(background);
  switch (kind) {
    case "builtin":
      return { ...dials, kind, presetId: builtin?.presetId ?? FIRST_PICTURE };
    case "photo": {
      const backgroundId = photo?.backgroundId ?? pixels?.backgroundId;
      return backgroundId === undefined ? undefined : { ...dials, kind, backgroundId };
    }
    case "pixels":
      return pixels?.backgroundId === undefined
        ? { ...dials, kind }
        : { ...dials, kind, backgroundId: pixels.backgroundId };
    case "characters":
    case "flowing":
      return { ...dials, kind };
  }
}

/**
 * The pixel ground in another scene. Your picture prints the photo it had, else
 * the one the person last used as a ground, and is undefined until there is one.
 */
function sceneFor(scene: AppBackgroundScene, background: AppBackground): AppBackground | undefined {
  const { photo, pixels } = knownGrounds(background);
  const backgroundId =
    pixels?.backgroundId ?? (scene === "picture" ? photo?.backgroundId : undefined);
  if (scene === "picture" && backgroundId === undefined) return undefined;
  return {
    ...carry(background),
    kind: "pixels",
    scene,
    ...(backgroundId === undefined ? {} : { backgroundId }),
  };
}

/** The pixel field is always printed, so it offers only the two prints. */
const FIELD_EFFECTS = [
  { id: "pixelate", label: "Pixelate" },
  { id: "dither", label: "Dither" },
] as const satisfies ReadonlyArray<{ id: AppBackgroundEffect; label: string }>;

type Motion = "still" | "wave";

/**
 * Whether the ground moves, as the row shows it: a drawn field moves unless
 * a person chose Still; a printed picture moves only once a person chose Wave.
 */
function currentMotion(background: AppBackground): Motion {
  if (background.motion === "still") return "still";
  if (background.motion === "wave" || background.motion === "pulse") return "wave";
  return background.kind === "characters" ||
    background.kind === "pixels" ||
    background.kind === "flowing"
    ? "wave"
    : "still";
}

const EFFECTS = [
  { id: "none", label: "Off" },
  { id: "pixelate", label: "Pixelate" },
  { id: "dither", label: "Dither" },
  { id: "ascii", label: "ASCII" },
] as const satisfies ReadonlyArray<{ id: AppBackgroundEffect; label: string }>;

/**
 * The background on Settings › Appearance: a tile for each ground, drawn by
 * the renderer that draws it behind Octant, then what the chosen one is made
 * of (the picture catalog, the photo library) and one Adjust fold with
 * where it shows and how it is drawn.
 */
export function AppBackgroundSettings(props: AppBackgroundSettingsProps) {
  // Choosing "Photo" shows the photo controls; the setting itself only
  // changes once a photo exists, because a photo ground without a photo is
  // nothing.
  const [choice, setChoice] = useState<Choice>(choiceFor(props.background.kind));
  const [photos, setPhotos] = useState<ReadonlyArray<SidebarBackgroundMetadata>>([]);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState<string | null>(null);
  const [galleryResetKey, setGalleryResetKey] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const lightScheme = useLightScheme();
  const library = props.library;
  const background = props.background;
  const savedCharacters =
    background.kind === "characters"
      ? (background.characterSet ?? DEFAULT_CHARACTER_SET)
      : DEFAULT_CHARACTER_SET;
  // What the person is typing. A refused text stays in the box with its note
  // while the ground keeps the last good set.
  const [typed, setTyped] = useState(savedCharacters);
  const [typedRefused, setTypedRefused] = useState(false);
  const charactersBox = useRef<HTMLInputElement>(null);
  // The ground the character controls are previewing and have not saved yet.
  const unsaved = useRef<AppBackground | undefined>(undefined);
  useEffect(() => {
    // The box keeps what the person is typing; the saved value never overwrites it mid-edit.
    if (charactersBox.current !== null && document.activeElement === charactersBox.current) return;
    setTyped(savedCharacters);
    setTypedRefused(false);
  }, [savedCharacters]);
  const previewCharacters = (next: AppBackground) => {
    if (props.onPreview === undefined) {
      props.onChange(next);
      return;
    }
    unsaved.current = next;
    props.onPreview(next);
  };
  const saveCharacters = (next?: AppBackground) => {
    const pending = next ?? unsaved.current;
    unsaved.current = undefined;
    if (pending !== undefined) props.onChange(pending);
  };
  const field = background.kind === "pixels";
  const scene: AppBackgroundScene = (field ? background.scene : undefined) ?? "drift";
  const selectedId = requiredPhotoId(background) ?? null;
  const selectedPresetId = background.kind === "builtin" ? background.presetId : null;
  const selectedPreset = ZEN_BUILTIN_BACKGROUNDS.find((preset) => preset.id === selectedPresetId);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const showPhoto =
    choice === "photo" ||
    selectedId !== null ||
    (choice === "pixels" && field && scene === "picture");
  const showBuiltin = choice === "builtin" || selectedPresetId !== null;
  const showDials = choiceFor(background.kind) !== "none";
  const picture = background.kind === "builtin" || background.kind === "photo";
  const savedEffect = currentEffect(background);
  // The pixel field has two prints; it dithers unless it was told to pixelate.
  const effect: AppBackgroundEffect = field && savedEffect !== "pixelate" ? "dither" : savedEffect;
  const printed = (picture && effect !== "none") || field;
  // A picture is printed, whether the ground is a photo or the pixel ground's
  // Picture scene.
  const printedPicture = picture || (field && scene === "picture");
  const motion = currentMotion(background);
  // Characters have no wave, so an ASCII print offers no Motion.
  const ascii = picture && effect === "ascii";
  const moves =
    (printed && !ascii) || background.kind === "characters" || background.kind === "flowing";
  // A photo dithered before the effect choice existed prints at 2 px and 4
  // colours. Choosing an effect or moving one slider saves an explicit effect,
  // which retires that legacy reading, so the values it stood for are saved
  // with it rather than jumping to the decoded defaults.
  const legacyPrint =
    background.kind === "photo" && background.effect === undefined && effect === "dither";
  const printCell = legacyPrint
    ? 2
    : ascii
      ? asciiCellFor(background.effectCell)
      : background.effectCell;
  const printTones = legacyPrint ? 4 : background.effectTones;

  useEffect(() => {
    setChoice(choiceFor(background.kind));
  }, [background.kind]);

  useEffect(() => {
    if (!showPhoto || library === undefined) return;
    let cancelled = false;
    library
      .list()
      .then((list) => {
        if (cancelled) return;
        // An upload that finished while this list was in flight is not in it
        // yet; keep what the row already knows rather than let a stale list
        // take a fresh photo away.
        setPhotos((current) => {
          const listed = new Set(list.map((photo) => String(photo.id)));
          return [...current.filter((photo) => !listed.has(String(photo.id))), ...list];
        });
      })
      .catch(() => {
        if (!cancelled) setStatus("Octant could not list the photos on this computer.");
      });
    return () => {
      cancelled = true;
    };
  }, [library, showPhoto]);

  // Bringing a photo back reads the library first, so the answer lands only
  // while the ground it replaces still shows, no newer choice has replaced it
  // and the row is still on screen.
  const latestChoice = useRef(0);
  const shown = useRef(background);
  useEffect(() => {
    shown.current = background;
  }, [background]);
  useEffect(
    () => () => {
      latestChoice.current += 1;
    },
    [],
  );

  const bring = (ground: (from: AppBackground) => AppBackground | undefined) => {
    latestChoice.current += 1;
    const press = latestChoice.current;
    setStatus(undefined);
    const next = ground(background);
    // A photo ground without a photo is nothing, so it is saved once one is picked.
    if (next === undefined) return;
    const photoId = requiredPhotoId(next);
    if (photoId === undefined || library === undefined) {
      props.onChange(next);
      return;
    }
    void library
      .list()
      .then(
        (listed) => listed.some((candidate) => String(candidate.id) === photoId),
        // A library that cannot be read keeps the photo, as an import does.
        () => true,
      )
      .then((kept) => {
        if (press !== latestChoice.current || shown.current.kind !== background.kind) return;
        // A dial may have moved while the library was read.
        const now = ground(shown.current);
        if (now === undefined) return;
        if (kept) {
          props.onChange(now);
        } else if (now.kind === "pixels") {
          const { backgroundId: _gone, ...rest } = now;
          props.onChange(rest);
        }
      });
  };

  const choose = (kind: Choice) => {
    setChoice(kind);
    // The tile shows a picture, so a click on it draws that one, and the
    // catalog opens beside it for another, unless None had put it aside.
    if (kind === "builtin" && !(background.kind === "none" && background.previous?.kind === kind)) {
      setCatalogOpen(true);
    }
    bring((from) => (kind === "none" ? plainAppBackground(from) : groundFor(kind, from)));
  };

  const pickBuiltin = (presetId: BuiltinPresetId) => {
    setStatus(undefined);
    props.onChange({ ...dialsFor("builtin", background), kind: "builtin", presetId });
  };

  // Under the pixel ground a photo is the Picture scene's, printed in two
  // tones; anywhere else it is a photo ground.
  const withPhoto = (backgroundId: SidebarBackgroundMetadata["id"]): AppBackground =>
    choice === "pixels" && field
      ? { ...carry(background), kind: "pixels", scene: "picture", backgroundId }
      : { ...dialsFor("photo", background), kind: "photo", backgroundId };

  const pick = (photo: SidebarBackgroundMetadata) => {
    setStatus(undefined);
    props.onChange(withPhoto(photo.id));
  };

  const removePhoto = async (photo: SidebarBackgroundMetadata) => {
    setConfirmingRemoval(null);
    if (library?.remove === undefined) return;
    setBusy(true);
    setStatus(undefined);
    try {
      await library.remove(String(photo.id));
      setPhotos((current) => current.filter((candidate) => candidate.id !== photo.id));
      // Base UI's RadioGroup composite tracks its roving tab stop by numeric
      // index and does not revalidate when an earlier item unmounts; remounting
      // the group on removal re-derives the tab stop from the surviving checked
      // (or first) photo.
      setGalleryResetKey((current) => current + 1);
      setStatus(PHOTO_REMOVED);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The photo could not be removed.");
    } finally {
      setBusy(false);
    }
  };

  const setPhotoOpacity = (value: number) => {
    const percent = Math.round(Math.min(100, Math.max(0, value))) as AppBackgroundPercent;
    props.onChange({ ...background, photoOpacity: percent });
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.item(0);
    event.currentTarget.value = "";
    if (file === null || file === undefined || library === undefined) return;
    setBusy(true);
    setStatus(undefined);
    try {
      const uploaded = await library.upload(file);
      setPhotos((current) => [uploaded, ...current.filter((photo) => photo.id !== uploaded.id)]);
      props.onChange(withPhoto(uploaded.id));
      setStatus(PHOTO_ADDED);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The photo could not be uploaded.");
    } finally {
      setBusy(false);
    }
  };

  const current = photos.find((photo) => String(photo.id) === selectedId);
  const fetcher = library?.fetch ?? NO_PHOTO;
  const shownWhere =
    background.scope === "everywhere" ? "Shows on everything" : "Shows on start screens";
  const effectName = (field ? FIELD_EFFECTS : EFFECTS).find((option) => option.id === effect);
  const adjustState = [
    field ? SCENES.find((option) => option.id === scene)?.label : undefined,
    (picture && effect !== "none") || field ? effectName?.label : undefined,
    shownWhere,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");

  return (
    <SettingsSection className="settings-app-background" title="Background">
      <div className="setgroup">
        <SettingRow
          focused={props.focused === true}
          label="Background"
          labelledBySection
          scope="app"
          settingId="app-background"
        >
          <OctantRadioGroup
            aria-label="Application background"
            className="settings-ground-tiles"
            onValueChange={(next) => {
              const source = SOURCES.find((option) => option.id === next);
              if (source !== undefined) choose(source.id);
            }}
            value={choice}
          >
            {SOURCES.map((source) => (
              <GroundTile
                fetcher={fetcher}
                ground={source.id === "none" ? undefined : groundFor(source.id, background)}
                key={source.id}
                label={source.label}
                missingPhoto={source.id === "photo"}
                value={source.id}
              />
            ))}
          </OctantRadioGroup>
          {props.increasedContrast === true ? (
            <p className="settings-app-background__note">Hidden while Increased contrast is on.</p>
          ) : null}
          {props.preview}
        </SettingRow>
        {showBuiltin ? (
          // The catalog folds into a row that names the picture in use: open
          // on every visit, its five groups were the tallest thing in Settings.
          <SettingsFold
            className="settings-app-background__catalog"
            onOpenChange={setCatalogOpen}
            open={catalogOpen}
            state={selectedPreset === undefined ? undefined : presetName(selectedPreset.title)}
            title="All pictures"
          >
            {CATALOG_GROUPS.map((group) => {
              const presets = ZEN_BUILTIN_BACKGROUNDS.filter((preset) => preset.group === group);
              return (
                <div className="settings-app-background__group" key={group}>
                  <h3 className="settings-app-background__group-title">{GROUP_TITLES[group]}</h3>
                  <OctantRadioGroup
                    aria-label={`${GROUP_TITLES[group]} pictures`}
                    className="settings-app-background__preset-grid"
                    onValueChange={(next) => {
                      const preset = presets.find((candidate) => candidate.id === next);
                      if (preset !== undefined) pickBuiltin(preset.id);
                    }}
                    value={selectedPresetId ?? ""}
                  >
                    {presets.map((preset) => (
                      <OctantRadioGroupItem
                        aria-label={preset.title}
                        className="settings-app-background__preset"
                        key={preset.id}
                        value={preset.id}
                        variant="bare"
                      >
                        <img
                          alt={`${preset.title} preview`}
                          className="settings-app-background__preset-thumb"
                          loading="lazy"
                          src={
                            "stillSrc" in preset
                              ? preset.stillSrc
                              : lightScheme && "lightSrc" in preset
                                ? preset.lightSrc
                                : preset.src
                          }
                        />
                        <span className="settings-app-background__preset-name">
                          {presetName(preset.title)}
                        </span>
                        {/* A tile takes the room its picture and name need. An
                            empty caption line under every still tile stretched
                            the chosen tile's ground far below its name. */}
                        {preset.motion === "animated" ? (
                          <span
                            aria-hidden="true"
                            className="settings-app-background__preset-motion"
                          >
                            Animated
                          </span>
                        ) : null}
                        {selectedPresetId === preset.id ? (
                          <span aria-hidden="true" className="settings-app-background__preset-mark">
                            <Check size={12} />
                          </span>
                        ) : null}
                      </OctantRadioGroupItem>
                    ))}
                  </OctantRadioGroup>
                </div>
              );
            })}
          </SettingsFold>
        ) : null}
        {showPhoto ? (
          <>
            <SettingRow
              description={LIMITS}
              label="Photo"
              scope="app"
              settingId="app-background-photo"
            >
              <div className="settings-app-background__photo">
                <PhotoThumbnail
                  library={library}
                  photo={selectedId === null ? undefined : current}
                />
                <input
                  accept={ACCEPTED_TYPES}
                  aria-label="Choose a photo to upload"
                  className="settings-app-background__file"
                  disabled={busy || library === undefined}
                  onChange={(event) => void upload(event)}
                  ref={fileInput}
                  type="file"
                />
                <OctantButton
                  disabled={busy || library === undefined}
                  onClick={() => fileInput.current?.click()}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {selectedId === null ? "Upload photo" : "Replace photo"}
                </OctantButton>
              </div>
            </SettingRow>
            {library === undefined ? null : (
              <div className="settings-app-background__gallery">
                {/* The row and its status line hold their height from the first
                  paint, so a list that arrives, a photo that is added or a
                  refusal moves nothing around them. */}
                <div className="settings-app-background__gallery-head">
                  <span className="settings-app-background__gallery-title">On this computer</span>
                  <span
                    className="settings-app-background__gallery-status"
                    data-tone={status === PHOTO_ADDED || status === PHOTO_REMOVED ? "done" : "note"}
                    role="status"
                  >
                    {status ?? ""}
                  </span>
                </div>
                <OctantRadioGroup
                  aria-label="Photos on this computer"
                  className="settings-app-background__gallery-row"
                  key={galleryResetKey}
                  onValueChange={(next) => {
                    const photo = photos.find((candidate) => String(candidate.id) === next);
                    if (photo !== undefined) pick(photo);
                  }}
                  value={selectedId ?? ""}
                >
                  {photos.map((photo) => (
                    <PhotoTile
                      busy={busy}
                      checked={selectedId === String(photo.id)}
                      confirming={confirmingRemoval === String(photo.id)}
                      key={String(photo.id)}
                      library={library}
                      onAskRemove={() => setConfirmingRemoval(String(photo.id))}
                      onCancelRemove={() => setConfirmingRemoval(null)}
                      onRemove={() => void removePhoto(photo)}
                      photo={photo}
                    />
                  ))}
                  {photos.length === 0 ? (
                    <p className="settings-app-background__gallery-empty">
                      Photos you add appear here.
                    </p>
                  ) : null}
                </OctantRadioGroup>
              </div>
            )}
          </>
        ) : null}
        {status === undefined || (showPhoto && library !== undefined) ? null : (
          <p className="settings-app-background__note" role="status">
            {status}
          </p>
        )}
        {showDials ? (
          <SettingsFold
            className="settings-app-background__adjust"
            state={adjustState}
            title="Adjust"
          >
            <SettingRow
              description="With Start screens, a short thread keeps it under the text."
              label="Show behind"
              scope="app"
              settingId="app-background-scope"
            >
              <OctantToggleGroup<AppBackground["scope"]>
                aria-label="Where the background shows"
                onValueChange={([scope]) => {
                  if (scope !== undefined) props.onChange({ ...background, scope });
                }}
                value={[background.scope]}
              >
                <OctantToggleGroupItem value="welcome">Start screens</OctantToggleGroupItem>
                <OctantToggleGroupItem value="everywhere">Everything</OctantToggleGroupItem>
              </OctantToggleGroup>
            </SettingRow>
            {/* Scene belongs to the pixel ground: once another ground is chosen
              it goes, even before a picture is picked for it. */}
            {field && choice === "pixels" ? (
              <SettingRow label="Scene" scope="app" settingId="app-background-scene">
                <OctantRadioGroup
                  aria-label="Pixel ground scene"
                  className="settings-ground-tiles settings-ground-tiles--scenes"
                  onValueChange={(next) => {
                    const chosen = SCENES.find((option) => option.id === next);
                    if (chosen === undefined) return;
                    bring((from) => sceneFor(chosen.id, from) ?? { ...from, scene: chosen.id });
                  }}
                  value={scene}
                >
                  {SCENES.map((option) => (
                    <GroundTile
                      fetcher={fetcher}
                      // Chosen without a photo, Your picture draws none until one
                      // is picked, so its tile shows no other ground's photo.
                      ground={
                        option.id === "picture" && scene === "picture" && selectedId === null
                          ? undefined
                          : sceneFor(option.id, background)
                      }
                      key={option.id}
                      label={option.label}
                      missingPhoto={option.id === "picture"}
                      value={option.id}
                    />
                  ))}
                </OctantRadioGroup>
              </SettingRow>
            ) : null}
            {background.kind === "photo" ? (
              <SettingRow
                label="Photo strength"
                scope="app"
                settingId="app-background-photo-opacity"
              >
                <SliderField
                  aria-label="Photo strength"
                  className="settings-view__range"
                  max={100}
                  min={0}
                  onChange={(event) => setPhotoOpacity(Number(event.currentTarget.value))}
                  step={1}
                  format={(value) => `${String(value)}%`}
                  value={background.photoOpacity}
                />
              </SettingRow>
            ) : null}
            {picture || field ? (
              <SettingRow label="Effect" scope="app" settingId="app-background-effect">
                <OctantToggleGroup<AppBackgroundEffect>
                  aria-label="Background effect"
                  onValueChange={(value) => {
                    const next = value[0];
                    if (next === undefined) return;
                    // The size and the shades stay as they are, so a print
                    // comes back as it was once another has been tried.
                    const sizes = legacyPrint
                      ? { effectCell: printCell, effectTones: printTones }
                      : {};
                    props.onChange({ ...background, ...sizes, effect: next });
                  }}
                  value={[effect]}
                >
                  {(field ? FIELD_EFFECTS : EFFECTS).map((option) => (
                    <OctantToggleGroupItem key={option.id} value={option.id}>
                      {option.label}
                    </OctantToggleGroupItem>
                  ))}
                </OctantToggleGroup>
              </SettingRow>
            ) : null}
            {printed ? (
              <SettingRow
                label={ascii ? "Character size" : "Pixel size"}
                scope="app"
                settingId="app-background-effect-cell"
              >
                <SliderField
                  aria-label={ascii ? "Character size" : "Pixel size"}
                  className="settings-view__range"
                  format={(value) => `${String(value)} px`}
                  max={16}
                  min={ascii ? ASCII_MIN_CELL : 2}
                  onChange={(event) =>
                    props.onChange({
                      ...background,
                      effect,
                      effectCell: Number(event.currentTarget.value),
                      effectTones: printTones,
                    })
                  }
                  step={1}
                  value={printCell}
                />
              </SettingRow>
            ) : null}
            {(picture && effect === "dither") || field ? (
              <SettingRow
                description="Fewer looks bolder."
                label="Colors"
                scope="app"
                settingId="app-background-effect-tones"
              >
                <SliderField
                  aria-label="Colors"
                  className="settings-view__range"
                  format={(value) => `${String(value)} shades`}
                  max={16}
                  min={2}
                  onChange={(event) =>
                    props.onChange({
                      ...background,
                      effect,
                      effectCell: printCell,
                      effectTones: Number(event.currentTarget.value),
                    })
                  }
                  step={1}
                  value={printTones}
                />
              </SettingRow>
            ) : null}
            {background.kind === "characters" ? (
              <>
                <SettingRow
                  description={
                    // The note takes the hint's place, so the row never grows as it comes and goes.
                    <span role="status">{typedRefused ? REFUSED_CHARACTERS : CHARACTERS_HINT}</span>
                  }
                  label="Characters"
                  scope="app"
                  settingId="app-background-characters"
                >
                  <span className="settings-app-background__characters">
                    <OctantInput
                      aria-label="Characters"
                      autoComplete="off"
                      className="settings-view__text-input"
                      onBlur={() => saveCharacters()}
                      onChange={(event) => {
                        const text = event.currentTarget.value;
                        setTyped(text);
                        const cleaned = cleanCharacterSet(text);
                        setTypedRefused(cleaned.status === "refused");
                        if (cleaned.status === "ok") {
                          previewCharacters({ ...background, characterSet: cleaned.characterSet });
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") saveCharacters();
                      }}
                      ref={charactersBox}
                      spellCheck={false}
                      type="text"
                      value={typed}
                    />
                    <OctantSelectField
                      aria-label="Starter character set"
                      className="settings-view__select"
                      onValueChange={(next) => {
                        const starter = STARTER_SETS.find((option) => option.id === next);
                        if (starter !== undefined) {
                          setTyped(starter.characters);
                          setTypedRefused(false);
                          saveCharacters({ ...background, characterSet: starter.characters });
                        }
                      }}
                      options={[
                        ...STARTER_SETS.map((option) => ({ id: option.id, label: option.label })),
                        { id: "custom", label: "Custom", disabled: true },
                      ]}
                      value={
                        STARTER_SETS.find((option) => option.characters === savedCharacters)?.id ??
                        "custom"
                      }
                    />
                  </span>
                </SettingRow>
                <SettingRow
                  label="Pattern"
                  scope="app"
                  settingId="app-background-character-pattern"
                >
                  <OctantSelectField
                    aria-label="Character pattern"
                    className="settings-view__select"
                    onValueChange={(next) => {
                      const pattern = CHARACTER_PATTERNS.find((option) => option.id === next);
                      if (pattern !== undefined) {
                        saveCharacters({ ...background, characterPattern: pattern.id });
                      }
                    }}
                    options={CHARACTER_PATTERNS.map((option) => ({
                      id: option.id,
                      label: option.label,
                    }))}
                    value={background.characterPattern ?? "cycle"}
                  />
                </SettingRow>
                <SettingRow
                  label="Density"
                  scope="app"
                  settingId="app-background-character-density"
                >
                  <SliderField
                    aria-label="Density"
                    className="settings-view__range"
                    format={(value) => `${String(value)}%`}
                    max={100}
                    min={0}
                    onBlur={() => saveCharacters()}
                    onChange={(event) =>
                      previewCharacters({
                        ...background,
                        characterDensity: Number(event.currentTarget.value),
                      })
                    }
                    onKeyUp={() => saveCharacters()}
                    onPointerUp={() => saveCharacters()}
                    step={1}
                    value={background.characterDensity ?? DEFAULT_CHARACTER_LEVEL}
                  />
                </SettingRow>
                <SettingRow
                  description="Zero holds one frame."
                  label="Speed"
                  scope="app"
                  settingId="app-background-character-speed"
                >
                  <SliderField
                    aria-label="Speed"
                    className="settings-view__range"
                    format={(value) => `${String(value)}%`}
                    max={100}
                    min={0}
                    onBlur={() => saveCharacters()}
                    onChange={(event) =>
                      previewCharacters({
                        ...background,
                        characterSpeed: Number(event.currentTarget.value),
                      })
                    }
                    onKeyUp={() => saveCharacters()}
                    onPointerUp={() => saveCharacters()}
                    step={1}
                    value={background.characterSpeed ?? DEFAULT_CHARACTER_LEVEL}
                  />
                </SettingRow>
              </>
            ) : null}
            {moves ? (
              <SettingRow
                description={
                  printedPicture
                    ? "Wave moves the pixels when you click a start screen."
                    : background.kind === "flowing"
                      ? undefined
                      : "Wave drifts, and follows your click on a start screen."
                }
                label="Motion"
                scope="app"
                settingId="app-background-motion"
              >
                <OctantToggleGroup<Motion>
                  aria-label="Background motion"
                  onValueChange={(value) => {
                    const next = value[0];
                    if (next !== undefined) props.onChange({ ...background, motion: next });
                  }}
                  value={[motion]}
                >
                  <OctantToggleGroupItem value="still">Still</OctantToggleGroupItem>
                  <OctantToggleGroupItem value="wave">Wave</OctantToggleGroupItem>
                </OctantToggleGroup>
              </SettingRow>
            ) : null}
            {background.kind === "characters" ? (
              <SettingRow
                description="Puts the characters, pattern, density and speed back."
                label="Reset characters"
                scope="app"
                settingId="app-background-characters-reset"
              >
                <OctantButton
                  onClick={() => {
                    const {
                      characterSet: _set,
                      characterDensity: _density,
                      characterSpeed: _speed,
                      characterPattern: _pattern,
                      ...rest
                    } = background;
                    setTyped(DEFAULT_CHARACTER_SET);
                    setTypedRefused(false);
                    saveCharacters(rest);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Reset
                </OctantButton>
              </SettingRow>
            ) : null}
          </SettingsFold>
        ) : null}
      </div>
    </SettingsSection>
  );
}

/** A tile is about a quarter of a start screen, so its cells are drawn finer. */
const TILE_CELL = 2;
const TILE_ASCII_CELL = 10;

/**
 * One ground to choose, drawn small by the renderer that draws it behind
 * Octant, on the page's own colour with a composer's outline at its foot. It
 * holds one frame: six moving pictures side by side say nothing more.
 */
function GroundTile(props: {
  readonly value: string;
  readonly label: string;
  readonly ground: AppBackground | undefined;
  /** Draws a picture's outline while there is no photo to show. */
  readonly missingPhoto?: boolean;
  readonly fetcher: BackgroundImageFetcher;
}) {
  // A photo that has left the library draws nothing, so the outline stands in for
  // it, only while the tile still asks for that photo.
  const { fetcher } = props;
  const [unread, setUnread] = useState<string>();
  const read = useCallback<BackgroundImageFetcher>(
    async (id) => {
      try {
        const photo = await fetcher(id);
        setUnread((failed) => (failed === id ? undefined : failed));
        return photo;
      } catch (error) {
        setUnread(id);
        throw error;
      }
    },
    [fetcher],
  );
  const outlined =
    props.ground === undefined
      ? props.missingPhoto === true
      : unread !== undefined && requiredPhotoId(props.ground) === unread;
  const resolved =
    props.ground === undefined
      ? undefined
      : resolveAppBackground({ ...DEFAULT_THEME_SETTINGS, appBackground: props.ground }, true);
  return (
    <OctantRadioGroupItem
      aria-label={props.label}
      className="settings-ground-tile"
      value={props.value}
      variant="bare"
    >
      <span aria-hidden="true" className="settings-ground-tile__page" data-octant-ground-sample>
        {resolved === undefined ? null : (
          <AppBackdrop
            fetcher={read}
            placement="sample"
            resolved={{
              ...resolved,
              effect: {
                ...resolved.effect,
                cell: resolved.effect.kind === "ascii" ? TILE_ASCII_CELL : TILE_CELL,
              },
            }}
          />
        )}
        {outlined ? <ImageIcon size={16} /> : null}
        <span className="settings-ground-tile__composer" />
      </span>
      <span aria-hidden="true" className="settings-ground-tile__label">
        {props.label}
      </span>
    </OctantRadioGroupItem>
  );
}

function usePhotoUrl(
  library: BackgroundImageLibrary | undefined,
  photoId: string | undefined,
): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (library === undefined || photoId === undefined) {
      setUrl(null);
      return;
    }
    let revoked = false;
    let created: string | null = null;
    library
      .fetch(photoId)
      .then((blob) => {
        if (revoked) return;
        created = URL.createObjectURL(blob);
        setUrl(created);
      })
      .catch(() => {
        if (!revoked) setUrl(null);
      });
    return () => {
      revoked = true;
      if (created !== null) URL.revokeObjectURL(created);
    };
  }, [library, photoId]);
  return url;
}

/** The photo in use, or the empty frame that says none is chosen yet. */
function PhotoThumbnail(props: {
  readonly library: BackgroundImageLibrary | undefined;
  readonly photo: SidebarBackgroundMetadata | undefined;
}) {
  const url = usePhotoUrl(
    props.library,
    props.photo === undefined ? undefined : String(props.photo.id),
  );
  return (
    <span
      aria-label={props.photo === undefined ? "No photo chosen" : props.photo.displayName}
      className="settings-app-background__thumb"
      data-empty={url === null ? "true" : "false"}
      role="img"
    >
      {url === null ? <ImageIcon aria-hidden="true" size={16} /> : <img alt="" src={url} />}
    </span>
  );
}

/**
 * One photo in the gallery: a radio that uses it, and a small Remove that
 * shows when the tile is pointed at or focused. Asking to remove swaps that
 * control for Remove and Keep over the same tile, so nothing around it moves.
 * The photo in use has no Remove: the host refuses to delete it.
 */
function PhotoTile(props: {
  readonly busy: boolean;
  readonly checked: boolean;
  readonly confirming: boolean;
  readonly library: BackgroundImageLibrary | undefined;
  readonly onAskRemove: () => void;
  readonly onCancelRemove: () => void;
  readonly onRemove: () => void;
  readonly photo: SidebarBackgroundMetadata;
}) {
  const url = usePhotoUrl(props.library, String(props.photo.id));
  const canRemove = props.library?.remove !== undefined && !props.checked;
  return (
    <div className="settings-app-background__tile" data-confirming={props.confirming}>
      <OctantRadioGroupItem
        aria-label={props.photo.displayName}
        className="settings-app-background__tile-pick"
        title={props.photo.displayName}
        value={String(props.photo.id)}
      >
        {url === null ? null : <img alt="" src={url} />}
      </OctantRadioGroupItem>
      {canRemove && !props.confirming ? (
        <OctantIconButton
          className="settings-app-background__tile-remove"
          disabled={props.busy}
          label={`Remove ${props.photo.displayName}`}
          onClick={props.onAskRemove}
          type="button"
        >
          <span aria-hidden="true" className="settings-app-background__tile-remove-mark">
            <X size={12} />
          </span>
        </OctantIconButton>
      ) : null}
      {props.confirming ? (
        <div
          className="settings-app-background__tile-confirm"
          role="group"
          aria-label={`Remove ${props.photo.displayName}?`}
        >
          <OctantButton onClick={props.onRemove} size="xs" type="button" variant="destructive">
            Remove
          </OctantButton>
          <OctantButton onClick={props.onCancelRemove} size="xs" type="button" variant="secondary">
            Keep
          </OctantButton>
        </div>
      ) : null}
    </div>
  );
}
