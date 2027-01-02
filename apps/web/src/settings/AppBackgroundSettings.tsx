import {
  DEFAULT_THEME_SETTINGS,
  type AppBackground,
  type AppBackgroundPercent,
} from "@octant/contracts/theme";
import type { ResolvedAppBackground } from "@octant/domain";
import {
  LANDSCAPE_DOTS,
  currentAppBackground,
  landscapeDots,
  landscapeOf,
  resolveAppBackground,
  type CurrentAppBackground,
  type LandscapeDots,
} from "@octant/domain/theme-policy";
import { DrawnTile, GroundPicker, PictureTile, PlainGround } from "../theme/GroundPicker";
import { ABSTRACT_PICTURES, FIELDS, SCENERIES } from "../theme/groundChoices";
import { NO_PHOTO } from "../theme/noPhoto";
import { OctantRadioGroup } from "../ui/base/OctantRadioGroup";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  chosenTile,
  drawnGround,
  effectDials,
  groundEffect,
  isSameTile,
  isTwoTonePhoto,
  lastPhoto,
  photoGround,
  pictureGround,
  plainGround,
  withEffect,
  withEffectDials,
  type BackgroundKind,
  type DrawnGround,
  type GroundEffect,
} from "./appBackgroundChoice";
import { GroundPlaces } from "./GroundPlaces";
import { PhotoTiles, type BackgroundImageLibrary } from "./PhotoTiles";
import { SettingRow, SettingsSection } from "./primitives";
import { SliderField } from "./SliderField";
import { usePhotos } from "./usePhotos";

export interface AppBackgroundSettingsProps {
  readonly background: AppBackground;
  /** The background in use by now. A photo can be on its way for longer than this page is open. */
  readonly latest: () => AppBackground;
  /** Increased contrast hides the ground; the row says so instead of pretending. */
  readonly increasedContrast?: boolean;
  /** In Mono a landscape is drawn in greys, on its tile as well. */
  readonly mono?: boolean;
  /** A deep link landed on this setting; the first control takes focus. */
  readonly focused?: boolean;
  readonly library?: BackgroundImageLibrary | undefined;
  readonly onChange: (next: AppBackground) => void;
}

const DOTS = [
  { id: "fine", label: "Fine" },
  { id: "medium", label: "Medium" },
  { id: "coarse", label: "Coarse" },
] as const satisfies ReadonlyArray<{ id: LandscapeDots; label: string }>;

type Effects = ReadonlyArray<{ readonly id: GroundEffect; readonly label: string }>;

/** What is drawn in the theme's ink is always printed, so it offers only the two prints. */
const INK_EFFECTS: Effects = [
  { id: "pixelate", label: "Pixelate" },
  { id: "dither", label: "Dither" },
];
const PICTURE_EFFECTS: Effects = [{ id: "none", label: "Off" }, ...INK_EFFECTS];
/** A person's own photo can take the theme's ink too. */
const PHOTO_EFFECTS: Effects = [...PICTURE_EFFECTS, { id: "two-tone", label: "Two tones" }];

/** Fainter than this a landscape is a smudge; None is the way to have nothing. */
const FAINTEST = 30;

/**
 * How many backgrounds have been chosen in this window. Counted, since a person can go
 * back to the one they came from, and for as long as the window is open, since a photo
 * can be on its way while the page is left and opened again.
 */
let choices = 0;

/**
 * Background on Settings › Appearance: sceneries, abstract ones and photos to
 * choose from, and a plain page; then how the chosen one is drawn and where it
 * shows.
 */
export function AppBackgroundSettings(props: AppBackgroundSettingsProps) {
  const { latest, library, onChange } = props;
  const background = currentAppBackground(props.background);
  const mono = props.mono === true;
  const chosen = chosenTile(background);
  const landscape = landscapeOf(background.kind === "pixels" ? background.scene : undefined);
  const ownPhoto = background.kind === "photo" || isTwoTonePhoto(background);
  const field = background.kind === "pixels" && landscape === undefined && !ownPhoto;
  const effects = field ? INK_EFFECTS : ownPhoto ? PHOTO_EFFECTS : PICTURE_EFFECTS;
  const effect = groundEffect(background);
  const print = effectDials(background);

  const photos = usePhotos(library);
  const addPhoto = async (file: File) => {
    const before = choices;
    const added = await photos.add(file);
    if (added === undefined) return;
    // A dial may have been turned meanwhile. Another background that was chosen, here or
    // elsewhere, is the later choice, and the photo only gets its tile.
    const now = currentAppBackground(latest());
    if (before === choices && isSameTile(background, now)) onChange(photoGround(now, added));
  };
  /** Another background. What was said about a photo is over with it. */
  const choose = (next: AppBackground) => {
    choices += 1;
    photos.hush();
    onChange(next);
  };

  const setStrength = (value: number) => {
    const percent = Math.round(Math.min(100, Math.max(0, value))) as AppBackgroundPercent;
    onChange(
      landscape === undefined
        ? { ...background, photoOpacity: percent }
        : { ...background, strength: percent },
    );
  };

  /** The tile in use among those of one kind: Signal is the name of one in two of them. */
  const chosenIn = (kind: BackgroundKind) => (chosen?.kind === kind ? chosen.tile : "");
  // A tile draws the ground choosing it brings, as the person last had it or as it starts.
  const drawnTile = ({ id, label }: { readonly id: DrawnGround; readonly label: string }) => (
    <DrawnTile
      ground={stillGround(drawnGround(background, id), mono)}
      key={id}
      label={label}
      value={id}
    />
  );

  return (
    <SettingsSection
      className="settings-app-background"
      description={whereItStands(background)}
      title="Background"
    >
      <div className="setgroup">
        <SettingRow
          focused={props.focused === true}
          label="Background"
          labelledBySection
          scope="app"
          settingId="app-background"
        >
          <GroundPicker<BackgroundKind>
            inUse={chosen?.kind}
            kinds={[
              {
                id: "scenery",
                label: "Scenery",
                tiles: (
                  <OctantRadioGroup
                    aria-label="Scenery"
                    className="ground-tiles"
                    onValueChange={(next) => {
                      const scenery = SCENERIES.find(({ id }) => id === next);
                      if (scenery !== undefined) choose(drawnGround(background, scenery.id));
                    }}
                    value={chosenIn("scenery")}
                  >
                    {SCENERIES.map(drawnTile)}
                  </OctantRadioGroup>
                ),
              },
              {
                id: "abstract",
                label: "Abstract",
                tiles: (
                  <OctantRadioGroup
                    aria-label="Abstract"
                    className="ground-tiles"
                    onValueChange={(next) => {
                      const picture = ABSTRACT_PICTURES.find(({ id }) => id === next);
                      if (picture !== undefined) choose(pictureGround(background, picture.id));
                      const drawn = FIELDS.find(({ id }) => id === next);
                      if (drawn !== undefined) choose(drawnGround(background, drawn.id));
                    }}
                    value={chosenIn("abstract")}
                  >
                    {ABSTRACT_PICTURES.map((picture) => (
                      <PictureTile key={picture.id} picture={picture} />
                    ))}
                    {FIELDS.map(drawnTile)}
                  </OctantRadioGroup>
                ),
              },
              {
                id: "photo",
                label: "Photo",
                tiles: (
                  <PhotoTiles
                    chosen={chosenIn("photo")}
                    last={lastPhoto(background)}
                    library={library}
                    onAdd={(file) => void addPhoto(file)}
                    onPhoto={(photoId) => choose(photoGround(background, photoId))}
                    onPicture={(presetId) => choose(pictureGround(background, presetId))}
                    photos={photos}
                  />
                ),
              },
            ]}
            label="Kinds of background"
            plain={
              <PlainGround
                chosen={chosen === undefined}
                label="None"
                onChoose={() => choose(plainGround(background))}
              />
            }
          />
          <p className="ground-picker__note" role="status">
            {photos.said}
          </p>
          {props.increasedContrast === true ? (
            <p className="settings-app-background__note">Hidden while contrast is increased.</p>
          ) : null}
        </SettingRow>
        {landscape === undefined ? null : (
          <SettingRow label="Dots" scope="app" settingId="app-background-dots">
            <OctantToggleGroup<LandscapeDots>
              aria-label="Dots"
              onValueChange={([dots]) => {
                if (dots === undefined) return;
                onChange({ ...background, effectCell: LANDSCAPE_DOTS[dots] });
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
        {landscape !== undefined || field || background.kind === "flowing" ? (
          <SettingRow
            {...(landscape === undefined
              ? {}
              : {
                  description:
                    "Small things in the picture move on your start screens while you use the window.",
                })}
            label="Motion"
            scope="app"
            settingId="app-background-motion"
          >
            <OctantToggleGroup<"still" | "wave">
              aria-label="Background motion"
              onValueChange={([motion]) => {
                if (motion !== undefined) onChange({ ...background, motion });
              }}
              value={[background.motion === "still" ? "still" : "wave"]}
            >
              <OctantToggleGroupItem value="still">Still</OctantToggleGroupItem>
              <OctantToggleGroupItem value="wave">
                {landscape === undefined ? "Wave" : "Moving"}
              </OctantToggleGroupItem>
            </OctantToggleGroup>
          </SettingRow>
        ) : null}
        {chosen === undefined ? null : (
          <SettingRow label="Show behind" scope="app" settingId="app-background-scope">
            <GroundPlaces
              fetcher={library?.fetch ?? NO_PHOTO}
              ground={stillGround(background, mono)}
              onChoose={(scope) => onChange({ ...background, scope })}
            />
          </SettingRow>
        )}
        {background.kind === "builtin" || ownPhoto || field ? (
          <>
            <SettingRow label="Effect" scope="app" settingId="app-background-effect">
              <OctantToggleGroup<GroundEffect>
                aria-label="Background effect"
                onValueChange={([next]) => {
                  if (next !== undefined) onChange(withEffect(background, next));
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
            {effect === "none" ? null : (
              <SettingRow label="Pixel size" scope="app" settingId="app-background-effect-cell">
                <SliderField
                  aria-label="Pixel size"
                  className="settings-view__range"
                  format={(value) => `${String(value)} px`}
                  max={16}
                  min={2}
                  onChange={(event) =>
                    onChange(
                      withEffectDials(background, {
                        effectCell: Number(event.currentTarget.value),
                      }),
                    )
                  }
                  step={1}
                  value={print.effectCell}
                />
              </SettingRow>
            )}
            {effect === "dither" || effect === "two-tone" || field ? (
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
                    onChange(
                      withEffectDials(background, {
                        effectTones: Number(event.currentTarget.value),
                      }),
                    )
                  }
                  step={1}
                  value={print.effectTones}
                />
              </SettingRow>
            ) : null}
          </>
        ) : null}
      </div>
    </SettingsSection>
  );
}

/** What the section says under its name: where the background in use is drawn. */
function whereItStands(background: CurrentAppBackground): string {
  if (chosenTile(background) === undefined) return "A plain page, with nothing drawn behind it.";
  const everywhere = background.scope === "everywhere";
  const landscape = landscapeOf(background.kind === "pixels" ? background.scene : undefined);
  if (landscape === undefined)
    return everywhere
      ? "Drawn behind everything in the window."
      : "Drawn behind your start screens and under short threads.";
  const place = everywhere
    ? "Drawn in dots behind the whole window."
    : "Drawn in dots behind the message box and your start screens.";
  // Signal has no light of that kind.
  return landscape === "signal"
    ? place
    : `${place} Its light comes on when something waits for you.`;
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
