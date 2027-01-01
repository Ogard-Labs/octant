import {
  DEFAULT_THEME_SETTINGS,
  type AppBackground,
  type AppBackgroundEffect,
  type AppBackgroundPercent,
  type AppBackgroundPrint,
  type AppBackgroundScene,
  type RememberedAppBackgrounds,
  type SidebarBackgroundMetadata,
} from "@octant/contracts/theme";
import { ZEN_BUILTIN_BACKGROUNDS } from "@octant/contracts/zen";
import {
  LANDSCAPE_DOTS,
  currentAppBackground,
  landscapeDots,
  landscapeOf,
  resolveAppBackground,
  type CurrentAppBackground,
  type LandscapeDots,
} from "@octant/domain/theme-policy";
import type { ResolvedAppBackground } from "@octant/domain";
import { Image as ImageIcon, X } from "../ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { GroundPlaces } from "./GroundPlaces";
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
  /** In Mono a landscape is drawn in greys, on its tile as well. */
  readonly mono?: boolean;
  /** A deep link landed on this setting; the first control takes focus. */
  readonly focused?: boolean;
  readonly library?: BackgroundImageLibrary | undefined;
  readonly onChange: (next: AppBackground) => void;
}

/** What a tile chooses: a scene of the pixel ground, or one of the other grounds. */
type Choice = AppBackgroundScene | "photo" | "flowing" | "builtin" | "none";
type GroundKind = "builtin" | "photo" | "pixels" | "flowing";

const ACCEPTED_TYPES = "image/png,image/jpeg,image/webp";
const PHOTO_ADDED = "Photo added.";
const PHOTO_REMOVED = "Photo removed.";
const LIMITS = "PNG, JPEG or WebP, up to 8 MB and 4096×4096.";

/** The scenery on the page itself, in the order the tiles stand. */
const SCENERY = [
  { id: "ridges", label: "Ridges" },
  { id: "dunes", label: "Dunes" },
  { id: "aurora", label: "Aurora" },
  { id: "fjord", label: "Fjord" },
  { id: "lighthouse", label: "Lighthouse" },
  { id: "undersea", label: "Undersea" },
  { id: "signal", label: "Signal" },
  { id: "photo", label: "Your photo" },
  { id: "none", label: "None" },
] as const satisfies ReadonlyArray<{ id: Choice; label: string }>;

/** What More backgrounds draws, before its pictures. */
const DRAWN = [
  { id: "burst", label: "Burst" },
  { id: "drift", label: "Drift" },
  { id: "flowing", label: "Flowing" },
  { id: "picture", label: "Two-tone photo" },
] as const satisfies ReadonlyArray<{ id: Choice; label: string }>;

type BuiltinPresetId = (typeof ZEN_BUILTIN_BACKGROUNDS)[number]["id"];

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

/** What the tiles say is chosen. A ground saved as the retired dot pattern draws nothing. */
function choiceFor(background: CurrentAppBackground): Choice {
  if (background.kind === "theme") return "none";
  return background.kind === "pixels" ? (background.scene ?? "drift") : background.kind;
}

/**
 * The badge under a tile is the one place a background says it moves, so a
 * title that already ends in "animated" drops it rather than saying it twice
 * ("Waving dots animated" beside a badge reading Animated).
 */
function presetName(title: string): string {
  return title.replace(/\s+animated$/i, "");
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
 * it was, so choosing that source again brings it back. A page that is already
 * plain keeps what it remembers.
 */
function plainAppBackground(background: CurrentAppBackground): AppBackground {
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
      return { ...left, photo: { backgroundId: ground.backgroundId, print } };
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

/** The photo a ground cannot be drawn without. */
function requiredPhotoId(background: AppBackground): string | undefined {
  if (background.kind === "photo") return String(background.backgroundId);
  return background.kind === "pixels" &&
    background.scene === "picture" &&
    background.backgroundId !== undefined
    ? String(background.backgroundId)
    : undefined;
}

/** A scene drawn in the theme's ink opens at the bolder four shades those are drawn for. */
const INK_TONES = 4;

/** Whether the pixel ground draws one of the scenes in the theme's ink. */
function drawnInInk(background: AppBackground): boolean {
  return background.kind === "pixels" && landscapeOf(background.scene) === undefined;
}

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

/**
 * The ground a tile draws, which is the one choosing it brings: as the person
 * last had it, or as it starts. Undefined for a photo until there is one.
 */
function groundFor(
  choice: Exclude<Choice, "builtin" | "none">,
  background: AppBackground,
): AppBackground | undefined {
  const { photo, pixels } = knownGrounds(background);
  if (choice === "flowing") return { ...dialsFor(choice, background), kind: choice };
  if (choice === "photo") {
    const backgroundId = photo?.backgroundId ?? pixels?.backgroundId;
    return backgroundId === undefined
      ? undefined
      : { ...dialsFor(choice, background), kind: choice, backgroundId };
  }
  // The photo printed in two tones is the one it had, else the one last used as a ground.
  const backgroundId =
    pixels?.backgroundId ?? (choice === "picture" ? photo?.backgroundId : undefined);
  if (choice === "picture" && backgroundId === undefined) return undefined;
  const dials = dialsFor("pixels", background);
  // The shades a landscape was saved with are not a choice: it draws in its own.
  const printedBefore = pixels !== undefined && landscapeOf(background.scene) === undefined;
  const bolder =
    landscapeOf(choice) === undefined &&
    !printedBefore &&
    dials.effectTones === DEFAULT_THEME_SETTINGS.appBackground.effectTones;
  return {
    ...dials,
    ...(bolder ? { effectTones: INK_TONES } : {}),
    kind: "pixels",
    scene: choice,
    ...(backgroundId === undefined ? {} : { backgroundId }),
  };
}

/** A scene in the theme's ink is always printed, so it offers only the two prints. */
const INK_EFFECTS = [
  { id: "pixelate", label: "Pixelate" },
  { id: "dither", label: "Dither" },
] as const satisfies ReadonlyArray<{ id: AppBackgroundEffect; label: string }>;

const EFFECTS = [
  { id: "none", label: "Off" },
  { id: "pixelate", label: "Pixelate" },
  { id: "dither", label: "Dither" },
] as const satisfies ReadonlyArray<{ id: AppBackgroundEffect; label: string }>;

type Motion = "still" | "wave";

/** Whether a drawn ground moves, as the row shows it: it does unless a person chose Still. */
function currentMotion(background: AppBackground): Motion {
  return background.motion === "still" ? "still" : "wave";
}

const DOTS = [
  { id: "fine", label: "Fine" },
  { id: "medium", label: "Medium" },
  { id: "coarse", label: "Coarse" },
] as const satisfies ReadonlyArray<{ id: LandscapeDots; label: string }>;

/** Fainter than this a landscape is a smudge; None is the way to have nothing. */
const FAINTEST = 30;

/**
 * Scenery on Settings › Appearance: a tile for each landscape, your photo and
 * none, drawn by the renderer that draws them in Octant; More backgrounds with
 * the ones in the theme's own ink and the picture catalog; then how the chosen
 * one is drawn and where it shows.
 */
export function AppBackgroundSettings(props: AppBackgroundSettingsProps) {
  const background = currentAppBackground(props.background);
  const saved = choiceFor(background);
  // Choosing a photo shows the photo controls; the setting itself only changes
  // once a photo exists, because a photo ground without a photo is nothing.
  const [choice, setChoice] = useState<Choice>(saved);
  const [photos, setPhotos] = useState<ReadonlyArray<SidebarBackgroundMetadata>>([]);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState<string | null>(null);
  const [galleryResetKey, setGalleryResetKey] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const lightScheme = useLightScheme();
  const library = props.library;
  const mono = props.mono === true;
  const landscape = landscapeOf(background.kind === "pixels" ? background.scene : undefined);
  const inInk = drawnInInk(background);
  const selectedId = requiredPhotoId(background) ?? null;
  const selectedPresetId = background.kind === "builtin" ? background.presetId : null;
  const selectedPreset = ZEN_BUILTIN_BACKGROUNDS.find((preset) => preset.id === selectedPresetId);
  const showPhoto = choice === "photo" || choice === "picture";
  const picture = background.kind === "builtin" || background.kind === "photo";
  const savedEffect = currentEffect(background);
  // A scene in ink has two prints; it dithers unless it was told to pixelate.
  const effect: AppBackgroundEffect = inInk && savedEffect !== "pixelate" ? "dither" : savedEffect;
  const printed = (picture && effect !== "none") || inInk;
  const motion = currentMotion(background);
  // A printed picture is still, and a landscape moves on the start screens only.
  const alive = landscape !== undefined;
  const moves = alive || (inInk && saved !== "picture") || background.kind === "flowing";
  // A photo dithered before the effect choice existed prints at 2 px and 4
  // colours. Choosing an effect or moving one slider saves an explicit effect,
  // which retires that legacy reading, so the values it stood for are saved
  // with it rather than jumping to the decoded defaults.
  const legacyPrint =
    background.kind === "photo" && background.effect === undefined && effect === "dither";
  const printCell = legacyPrint ? 2 : background.effectCell;
  const printTones = legacyPrint ? 4 : background.effectTones;

  useEffect(() => {
    setChoice(saved);
  }, [saved]);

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

  const bring = (ground: (from: CurrentAppBackground) => AppBackground | undefined) => {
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
        if (press !== latestChoice.current || choiceFor(shown.current) !== saved) return;
        // A dial may have moved while the library was read.
        const now = ground(shown.current);
        if (kept && now !== undefined) props.onChange(now);
      });
  };

  const choose = (next: Exclude<Choice, "builtin">) => {
    setChoice(next);
    bring((from) => (next === "none" ? plainAppBackground(from) : groundFor(next, from)));
  };

  const pickBuiltin = (presetId: BuiltinPresetId) => {
    latestChoice.current += 1;
    setStatus(undefined);
    props.onChange({ ...dialsFor("builtin", background), kind: "builtin", presetId });
  };

  // Under Two-tone photo a photo is printed in the theme's ink; anywhere else it
  // is a photo ground.
  const withPhoto = (backgroundId: SidebarBackgroundMetadata["id"]): AppBackground =>
    choice === "picture"
      ? { ...dialsFor("pixels", background), kind: "pixels", scene: "picture", backgroundId }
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

  const setStrength = (value: number) => {
    const percent = Math.round(Math.min(100, Math.max(0, value))) as AppBackgroundPercent;
    props.onChange(
      landscape === undefined
        ? { ...background, photoOpacity: percent }
        : { ...background, strength: percent },
    );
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
  const more =
    DRAWN.find((option) => option.id === saved)?.label ??
    (selectedPreset === undefined ? undefined : presetName(selectedPreset.title));
  const effects = inInk ? INK_EFFECTS : EFFECTS;
  // One still frame of the ground in use, as strongly as it is drawn.
  const resolved = useMemo(() => stillGround(background, mono), [background, mono]);
  const tile = (option: { readonly id: Exclude<Choice, "builtin">; readonly label: string }) => (
    <GroundTile
      fetcher={fetcher}
      // Chosen without a photo, it draws none until one is picked, so its tile
      // shows no other ground's photo.
      ground={
        option.id === "none" ||
        (option.id === "picture" && saved === "picture" && selectedId === null)
          ? undefined
          : groundFor(option.id, background)
      }
      key={option.id}
      label={option.label}
      missingPhoto={option.id === "photo" || option.id === "picture"}
      mono={mono}
      value={option.id}
    />
  );

  return (
    <SettingsSection
      className="settings-app-background"
      description={
        landscape === undefined && saved !== "none"
          ? background.scope === "everywhere"
            ? "Drawn behind everything in the window."
            : "Drawn behind your start screens and under short threads."
          : [
              background.scope === "everywhere"
                ? "Drawn in dots behind the whole window."
                : "Drawn in dots behind the message box and your start screens.",
              // Signal has no light of that kind.
              ...(landscape === "signal"
                ? []
                : ["Its light comes on when something waits for you."]),
            ].join(" ")
      }
      title="Scenery"
    >
      <div className="setgroup">
        <SettingRow
          focused={props.focused === true}
          label="Scenery"
          labelledBySection
          scope="app"
          settingId="app-background"
        >
          <OctantRadioGroup
            aria-label="Scenery"
            className="settings-ground-tiles settings-ground-tiles--scenery"
            onValueChange={(next) => {
              const source = SCENERY.find((option) => option.id === next);
              if (source !== undefined) choose(source.id);
            }}
            value={choice}
          >
            {SCENERY.map(tile)}
          </OctantRadioGroup>
          {props.increasedContrast === true ? (
            <p className="settings-app-background__note">Hidden while contrast is increased.</p>
          ) : null}
        </SettingRow>
        {/* What the page's tiles do not cover, behind one row that names the one in use. */}
        <SettingsFold
          className="settings-app-background__catalog"
          settingId="app-background-scene"
          state={more ?? "Rays, streaks, flowing color and pictures"}
          title="More backgrounds"
        >
          <div className="settings-app-background__group">
            <h3 className="settings-app-background__group-title">Drawn</h3>
            <OctantRadioGroup
              aria-label="Drawn backgrounds"
              className="settings-ground-tiles"
              onValueChange={(next) => {
                const drawn = DRAWN.find((option) => option.id === next);
                if (drawn !== undefined) choose(drawn.id);
              }}
              value={choice}
            >
              {DRAWN.map(tile)}
            </OctantRadioGroup>
          </div>
          {CATALOG_GROUPS.map((group) => {
            const presets = ZEN_BUILTIN_BACKGROUNDS.filter((preset) => preset.group === group);
            return (
              <div className="settings-app-background__group" key={group}>
                <h3 className="settings-app-background__group-title">{GROUP_TITLES[group]}</h3>
                <OctantRadioGroup
                  aria-label={`${GROUP_TITLES[group]} pictures`}
                  className="settings-ground-tiles"
                  onValueChange={(next) => {
                    const preset = presets.find((candidate) => candidate.id === next);
                    if (preset !== undefined) pickBuiltin(preset.id);
                  }}
                  value={selectedPresetId ?? ""}
                >
                  {presets.map((preset) => (
                    <OctantRadioGroupItem
                      aria-label={preset.title}
                      className="settings-ground-tile"
                      key={preset.id}
                      value={preset.id}
                      variant="bare"
                    >
                      <span className="settings-ground-tile__page">
                        <img
                          alt={`${preset.title} preview`}
                          className="settings-ground-tile__picture"
                          loading="lazy"
                          src={
                            "stillSrc" in preset
                              ? preset.stillSrc
                              : lightScheme && "lightSrc" in preset
                                ? preset.lightSrc
                                : preset.src
                          }
                        />
                      </span>
                      <span className="settings-ground-tile__label">
                        {presetName(preset.title)}
                        {preset.motion === "animated" ? (
                          <span aria-hidden="true" className="settings-ground-tile__motion">
                            Animated
                          </span>
                        ) : null}
                      </span>
                    </OctantRadioGroupItem>
                  ))}
                </OctantRadioGroup>
              </div>
            );
          })}
        </SettingsFold>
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
        {landscape === undefined ? null : (
          <SettingRow label="Dots" scope="app" settingId="app-background-dots">
            <OctantToggleGroup<LandscapeDots>
              aria-label="Dots"
              onValueChange={([dots]) => {
                if (dots === undefined) return;
                props.onChange({ ...background, effectCell: LANDSCAPE_DOTS[dots] });
              }}
              value={[landscapeDots(background.effectCell)]}
            >
              {DOTS.map((option) => (
                <OctantToggleGroupItem key={option.id} value={option.id}>
                  {option.label}
                </OctantToggleGroupItem>
              ))}
            </OctantToggleGroup>
          </SettingRow>
        )}
        {landscape === undefined && background.kind !== "photo" ? null : (
          <SettingRow label="Strength" scope="app" settingId="app-background-strength">
            <SliderField
              aria-label="Strength"
              className="settings-view__range"
              format={(value) => `${String(value)}%`}
              max={100}
              // One saved fainter keeps its place.
              min={
                landscape === undefined ? 0 : Math.min(FAINTEST, background.strength ?? FAINTEST)
              }
              onChange={(event) => setStrength(Number(event.currentTarget.value))}
              step={1}
              value={
                landscape === undefined ? background.photoOpacity : (background.strength ?? 100)
              }
            />
          </SettingRow>
        )}
        {moves ? (
          <SettingRow
            description={
              alive
                ? "Small things in the picture move on your start screens while you use the window."
                : "Wave drifts slowly while you use the window."
            }
            label="Motion"
            scope="app"
            settingId="app-background-motion"
          >
            <OctantToggleGroup<Motion>
              aria-label="Background motion"
              onValueChange={([next]) => {
                if (next !== undefined) props.onChange({ ...background, motion: next });
              }}
              value={[motion]}
            >
              <OctantToggleGroupItem value="still">Still</OctantToggleGroupItem>
              <OctantToggleGroupItem value="wave">
                {alive ? "Moving" : "Wave"}
              </OctantToggleGroupItem>
            </OctantToggleGroup>
          </SettingRow>
        ) : null}
        {saved === "none" ? null : (
          <SettingRow label="Show behind" scope="app" settingId="app-background-scope">
            <GroundPlaces
              fetcher={fetcher}
              ground={resolved}
              onChoose={(scope) => props.onChange({ ...background, scope })}
            />
          </SettingRow>
        )}
        {picture || inInk ? (
          <SettingsFold
            className="settings-app-background__adjust"
            state={effects.find((option) => option.id === effect)?.label}
            title="Effect"
          >
            <SettingRow label="Effect" scope="app" settingId="app-background-effect">
              <OctantToggleGroup<AppBackgroundEffect>
                aria-label="Background effect"
                onValueChange={([next]) => {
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
                {effects.map((option) => (
                  <OctantToggleGroupItem key={option.id} value={option.id}>
                    {option.label}
                  </OctantToggleGroupItem>
                ))}
              </OctantToggleGroup>
            </SettingRow>
            {printed ? (
              <SettingRow label="Pixel size" scope="app" settingId="app-background-effect-cell">
                <SliderField
                  aria-label="Pixel size"
                  className="settings-view__range"
                  format={(value) => `${String(value)} px`}
                  max={16}
                  min={2}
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
            {(picture && effect === "dither") || inInk ? (
              <SettingRow
                description="Fewer looks bolder."
                label="Colors"
                scope="app"
                settingId="app-background-effect-tones"
              >
                <SliderField
                  aria-label="Colors"
                  className="settings-view__range"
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
          </SettingsFold>
        ) : null}
      </div>
    </SettingsSection>
  );
}

/** One still frame of a ground, whatever the window itself is asked to leave out. */
function stillGround(ground: AppBackground, mono: boolean): ResolvedAppBackground {
  return resolveAppBackground(
    {
      ...DEFAULT_THEME_SETTINGS,
      ...(mono ? { style: "mono" as const } : {}),
      appBackground: ground,
    },
    true,
  );
}

/** A tile is about a tenth of a start screen, so its cells are drawn finer. */
const TILE_CELL = 2;

/**
 * One ground to choose, drawn small by the renderer that draws it behind
 * Octant. It holds one frame, whole and at full strength: six pictures side by
 * side are there to tell apart.
 */
function GroundTile(props: {
  readonly value: string;
  readonly label: string;
  readonly ground: AppBackground | undefined;
  /** Draws a picture's outline while there is no photo to show. */
  readonly missingPhoto?: boolean;
  readonly mono: boolean;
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
  const resolved = props.ground === undefined ? undefined : stillGround(props.ground, props.mono);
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
            resolved={
              resolved.landscape === undefined
                ? { ...resolved, effect: { ...resolved.effect, cell: TILE_CELL } }
                : { ...resolved, landscape: { ...resolved.landscape, strength: 1 } }
            }
          />
        )}
        {outlined ? <ImageIcon size={16} /> : null}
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
