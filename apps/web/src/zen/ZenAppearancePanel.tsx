import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  ZenAppearance,
  ZenBackground,
  ZenBackgroundFill,
  ZenDots,
  ZenGradientStyle,
  ZenGroundEffect,
  ZenScene,
} from "@octant/contracts/zen";
import { DEFAULT_ZEN_GROUND_EFFECT, getZenBuiltinBackground } from "@octant/contracts/zen";
import { resolveZenScene } from "@octant/domain/theme-policy";
import { PageSection } from "../surface/PageSection";
import {
  AddPictureTile,
  DrawnTile,
  GroundPicker,
  GroundTile,
  PictureTile,
  PlainGround,
  useTilesInPlace,
} from "../theme/GroundPicker";
import {
  ABSTRACT_PICTURES,
  ADDED_PHOTO_TYPES,
  FIELDS,
  PHOTOGRAPHS,
  SCENERIES,
  type BuiltinPicture,
} from "../theme/groundChoices";
import { ZEN_FILL_SEED_FROM, ZEN_FILL_SEED_TO } from "../theme/zenFillSeeds";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantRadioGroup } from "../ui/base/OctantRadioGroup";
import { OctantSlider } from "../ui/base/OctantSlider";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import type { ZenOwnPicture } from "./useZenOwnPicture";

export interface ZenAppearancePanelProps {
  readonly appearance: ZenAppearance;
  /** In Mono a landscape is drawn in greys, on its tile as well. */
  readonly mono?: boolean;
  /** The picture this space was given last. It keeps its tile while another background is in use. */
  readonly ownPicture?: ZenOwnPicture | undefined;
  /** Its file, once that has been read. */
  readonly ownPictureUrl?: string | undefined;
  readonly onUpdateAppearance?: (
    patch: Partial<ZenAppearance> & Pick<ZenAppearance, "dimming" | "elementOpacity">,
  ) => void;
  readonly onUploadBackground?: (file: File) => void;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

const EFFECTS = [
  { id: "none", label: "Off" },
  { id: "pixelate", label: "Pixelate" },
  { id: "dither", label: "Dither" },
] as const satisfies ReadonlyArray<{ id: ZenGroundEffect["kind"]; label: string }>;

const FILLS = [
  { id: "cover", label: "Fill" },
  { id: "contain", label: "Fit" },
  { id: "tile", label: "Tile" },
] as const satisfies ReadonlyArray<{ id: ZenBackgroundFill; label: string }>;

const GRADIENTS = [
  { id: "linear", label: "Linear" },
  { id: "radial", label: "Radial" },
  { id: "conic", label: "Conic" },
] as const satisfies ReadonlyArray<{ id: ZenGradientStyle; label: string }>;

const DOTS = [
  { id: "fine", label: "Fine" },
  { id: "medium", label: "Medium" },
  { id: "coarse", label: "Coarse" },
] as const satisfies ReadonlyArray<{ id: ZenDots; label: string }>;

type Picture = Extract<ZenBackground, { kind: "image" | "builtin" }>;
type Scene = Extract<ZenBackground, { kind: "scene" }>;
type GroundKind = BuiltinPicture["group"] | "scenery" | "color";

/** The tile of the picture a space was given, which is no picture of ours. */
const OWN_PICTURE = "own-picture";

function isPicture(background: ZenBackground): background is Picture {
  return background.kind === "image" || background.kind === "builtin";
}

/** The tile that stands for the background in use, or undefined for the app's. */
function chosenTile(
  background: ZenBackground,
): { readonly kind: GroundKind; readonly tile: string } | undefined {
  switch (background.kind) {
    case "theme":
      return undefined;
    case "solid":
    case "gradient":
      return { kind: "color", tile: "" };
    case "image":
      return { kind: "photo", tile: OWN_PICTURE };
    case "builtin": {
      const { group, id } = getZenBuiltinBackground(background.presetId);
      return { kind: group, tile: id };
    }
    case "scene": {
      const landscape = SCENERIES.some(({ id }) => id === background.scene);
      return { kind: landscape ? "scenery" : "abstract", tile: background.scene };
    }
  }
}

export function ZenAppearancePanel(props: ZenAppearancePanelProps) {
  const background = props.appearance.background;
  const picture = isPicture(background) ? background : undefined;
  const scene = background.kind === "scene" ? background : undefined;
  const chosen = chosenTile(background);
  const effect = props.appearance.groundEffect ?? DEFAULT_ZEN_GROUND_EFFECT;
  const mono = props.mono === true;
  // Dimming and a picture's own overlay both darken the ground and the
  // surface draws whichever is stronger. Two sliders for one result read as
  // a bug, so the panel shows one and writes both.
  const dim = Math.max(props.appearance.dimming, picture?.overlay ?? 0);
  const dimReadout = `${String(dim)}%`;
  const opacityReadout = `${String(Math.round(props.appearance.elementOpacity * 100))}%`;
  const fill: ZenBackgroundFill = picture?.fill ?? "cover";

  function update(patch: Partial<ZenAppearance>): void {
    props.onUpdateAppearance?.({
      dimming: props.appearance.dimming,
      elementOpacity: props.appearance.elementOpacity,
      ...patch,
    });
  }

  /**
   * A new ground keeps the darkness the Dim background dial shows. The dial reads the
   * stronger of the dimming and a picture's overlay, so leaving a picture
   * without writing that value down dropped the ground to the bare dimming.
   */
  function commit(next: ZenBackground): void {
    update({ dimming: dim, background: next });
  }

  function updateEffect(patch: Partial<ZenGroundEffect>): void {
    update({ groundEffect: { ...effect, ...patch } });
  }

  /** The dots and the stillness a person has chosen go along to the next scene. */
  const asScene = (drawn: ZenScene): Scene => ({
    kind: "scene",
    dots: scene?.dots ?? "medium",
    still: scene?.still ?? false,
    scene: drawn,
  });
  const choosePicture = (presetId: BuiltinPicture["id"]) =>
    commit({ kind: "builtin", presetId, overlay: dim, fill });

  const chosenIn = (kind: GroundKind) => (chosen?.kind === kind ? chosen.tile : "");
  const own = background.kind === "image" ? background : props.ownPicture;
  const hasOwn = own !== undefined;
  const photosInPlace = useTilesInPlace(hasOwn);
  const addButton = useRef<HTMLButtonElement>(null);
  const pressedOwn = useRef(false);
  // A picture whose file is gone takes the tile that was pressed with it, so the focus
  // goes to the one beside it, which adds another.
  useEffect(() => {
    if (!hasOwn && pressedOwn.current && document.activeElement === document.body)
      addButton.current?.focus();
  }, [hasOwn]);
  const drawnTile = ({ id, label }: { readonly id: ZenScene; readonly label: string }) => (
    <DrawnTile
      ground={resolveZenScene(asScene(id), { mono, reducedMotion: true })}
      key={id}
      label={label}
      value={id}
    />
  );
  const pictureTile = (shown: BuiltinPicture) => <PictureTile key={shown.id} picture={shown} />;

  return (
    <div className="zen-appearance">
      <PageSection
        actions={
          // The ground the rest of Octant stands on, with the dials set in Settings.
          <PlainGround
            chosen={chosen === undefined}
            label="Same as app"
            onChoose={() => commit({ kind: "theme" })}
          />
        }
        label="Background"
      >
        <GroundPicker<GroundKind>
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
                    if (scenery !== undefined) commit(asScene(scenery.id));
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
                    const shown = ABSTRACT_PICTURES.find(({ id }) => id === next);
                    if (shown !== undefined) choosePicture(shown.id);
                    const drawn = FIELDS.find(({ id }) => id === next);
                    if (drawn !== undefined) commit(asScene(drawn.id));
                  }}
                  value={chosenIn("abstract")}
                >
                  {ABSTRACT_PICTURES.map(pictureTile)}
                  {FIELDS.map(drawnTile)}
                </OctantRadioGroup>
              ),
            },
            {
              id: "photo",
              label: "Photo",
              tiles: (
                <div className="ground-tiles">
                  <AddPictureTile
                    accept={`${ADDED_PHOTO_TYPES},image/gif`}
                    disabled={props.onUploadBackground === undefined}
                    inputLabel="Choose a photo to upload"
                    onPick={(file) => props.onUploadBackground?.(file)}
                    ref={addButton}
                  />
                  <OctantRadioGroup
                    aria-label="Photo"
                    className="ground-tiles__choices"
                    onValueChange={(next) => {
                      pressedOwn.current = next === OWN_PICTURE;
                      const shown = PHOTOGRAPHS.find(({ id }) => id === next);
                      if (shown !== undefined) choosePicture(shown.id);
                      // It comes back in the fill it had, unless a picture in use says another.
                      if (next === OWN_PICTURE && own !== undefined)
                        commit({ ...own, overlay: dim, fill: picture?.fill ?? own.fill });
                    }}
                    value={photosInPlace ? chosenIn("photo") : ""}
                  >
                    {own === undefined ? null : (
                      <GroundTile label="Your picture" value={OWN_PICTURE}>
                        {props.ownPictureUrl === undefined ? null : (
                          <img alt="" className="ground-tile__picture" src={props.ownPictureUrl} />
                        )}
                      </GroundTile>
                    )}
                    {PHOTOGRAPHS.map(pictureTile)}
                  </OctantRadioGroup>
                </div>
              ),
            },
            {
              id: "color",
              label: "Color",
              tiles: <ColorFills background={background} onChoose={commit} />,
            },
          ]}
          label="Kinds of background"
        />
        {background.kind === "theme" ? (
          <p className="zen-appearance__note">
            The app’s background is chosen in Settings › Appearance.
          </p>
        ) : null}
        {scene === undefined || scene.scene === "flowing" ? null : (
          <ChoiceRow
            label="Dots"
            name="Zen dots"
            onChoose={(dots) => commit({ ...scene, dots })}
            options={DOTS}
            value={scene.dots}
          />
        )}
        {scene === undefined || chosen?.kind === "scenery" ? null : (
          <ChoiceRow
            label="Motion"
            name="Zen motion"
            onChoose={(motion) => commit({ ...scene, still: motion === "still" })}
            options={MOTIONS}
            value={scene.still ? "still" : "wave"}
          />
        )}
        {picture === undefined ? null : (
          <ChoiceRow
            label="Picture"
            name="Zen image fill"
            onChoose={(next) => commit({ ...picture, fill: next })}
            options={FILLS}
            value={fill}
          />
        )}
      </PageSection>

      <PageSection label="Look">
        <SliderRow
          label="Dim background"
          readout={dimReadout}
          slider={
            <OctantSlider
              aria-label="Dim background"
              aria-valuetext={dimReadout}
              max="90"
              min="0"
              onChange={(event) => {
                const next = Number(event.currentTarget.value);
                update({
                  dimming: next,
                  ...(picture === undefined ? {} : { background: { ...picture, overlay: next } }),
                });
              }}
              value={dim}
            />
          }
        />
        <SliderRow
          label="Window opacity"
          readout={opacityReadout}
          slider={
            <OctantSlider
              aria-label="Window opacity"
              aria-valuetext={opacityReadout}
              max="1"
              min="0.1"
              onChange={(event) => update({ elementOpacity: Number(event.currentTarget.value) })}
              step="0.05"
              value={props.appearance.elementOpacity}
            />
          }
        />
      </PageSection>

      {/* Only a picture can be printed through one: what is drawn has its dots. */}
      {picture === undefined ? null : (
        <PageSection label="Effect">
          <OctantToggleGroup<ZenGroundEffect["kind"]>
            aria-label="Zen ground effect"
            className="zen-appearance__segments zen-appearance__segments--wide"
            onValueChange={([next]) => {
              if (next !== undefined) updateEffect({ kind: next });
            }}
            value={[effect.kind]}
          >
            {EFFECTS.map((option) => (
              <OctantToggleGroupItem key={option.id} value={option.id}>
                {option.label}
              </OctantToggleGroupItem>
            ))}
          </OctantToggleGroup>
          {effect.kind === "none" ? null : (
            <SliderRow
              label="Pixel size"
              readout={`${String(effect.cell)} px`}
              slider={
                <OctantSlider
                  aria-label="Zen effect pixel size"
                  max="16"
                  min="2"
                  onChange={(event) => updateEffect({ cell: Number(event.currentTarget.value) })}
                  value={effect.cell}
                />
              }
            />
          )}
          {effect.kind === "dither" ? (
            <SliderRow
              label="Tones"
              readout={String(effect.levels)}
              slider={
                <OctantSlider
                  aria-label="Zen effect tones"
                  max="16"
                  min="2"
                  onChange={(event) => updateEffect({ levels: Number(event.currentTarget.value) })}
                  value={effect.levels}
                />
              }
            />
          ) : null}
        </PageSection>
      )}
    </div>
  );
}

const MOTIONS = [
  { id: "still", label: "Still" },
  { id: "wave", label: "Wave" },
] as const;

/** One choice of a few, with its name at the row's start. */
function ChoiceRow<Id extends string>(props: {
  readonly label: string;
  /** What the choice is called for a screen reader. */
  readonly name: string;
  readonly options: ReadonlyArray<{ readonly id: Id; readonly label: string }>;
  readonly value: Id;
  readonly onChoose: (next: Id) => void;
}) {
  return (
    <div className="zen-appearance__row">
      <span className="zen-appearance__label">{props.label}</span>
      <OctantToggleGroup<Id>
        aria-label={props.name}
        className="zen-appearance__segments"
        onValueChange={([next]) => {
          if (next !== undefined) props.onChoose(next);
        }}
        value={[props.value]}
      >
        {props.options.map((option) => (
          <OctantToggleGroupItem key={option.id} value={option.id}>
            {option.label}
          </OctantToggleGroupItem>
        ))}
      </OctantToggleGroup>
    </div>
  );
}

/** A colour of a person's own, or two of them in a gradient. */
function ColorFills(props: {
  readonly background: ZenBackground;
  readonly onChoose: (next: ZenBackground) => void;
}) {
  const { background } = props;
  const [solidColor, setSolidColor] = useState(
    background.kind === "solid" ? background.color : ZEN_FILL_SEED_FROM,
  );
  const [gradientFrom, setGradientFrom] = useState(
    background.kind === "gradient" ? background.from : ZEN_FILL_SEED_FROM,
  );
  const [gradientTo, setGradientTo] = useState(
    background.kind === "gradient" ? background.to : ZEN_FILL_SEED_TO,
  );
  const [gradientStyle, setGradientStyle] = useState<ZenGradientStyle>(
    background.kind === "gradient" ? (background.style ?? "linear") : "linear",
  );
  const [gradientAngle, setGradientAngle] = useState(
    background.kind === "gradient" ? background.angle : 180,
  );
  return (
    <div className="zen-appearance__colors">
      <ColorRow label="Solid color" onChange={setSolidColor} value={solidColor} />
      <OctantButton
        onClick={() => {
          if (!HEX.test(solidColor)) return;
          props.onChoose({ kind: "solid", color: solidColor });
        }}
        type="button"
        variant="secondary"
      >
        Apply solid color
      </OctantButton>
      <ChoiceRow
        label="Gradient"
        name="Gradient style"
        onChoose={setGradientStyle}
        options={GRADIENTS}
        value={gradientStyle}
      />
      <ColorRow label="Gradient start" onChange={setGradientFrom} value={gradientFrom} />
      <ColorRow label="Gradient end" onChange={setGradientTo} value={gradientTo} />
      <SliderRow
        label="Gradient angle"
        readout={`${String(gradientAngle)}°`}
        slider={
          <OctantSlider
            aria-label="Gradient angle"
            max="360"
            min="0"
            onChange={(event) => setGradientAngle(Number(event.currentTarget.value))}
            value={gradientAngle}
          />
        }
      />
      <OctantButton
        onClick={() => {
          if (!HEX.test(gradientFrom) || !HEX.test(gradientTo)) return;
          props.onChoose({
            kind: "gradient",
            style: gradientStyle,
            from: gradientFrom,
            to: gradientTo,
            angle: gradientAngle,
          });
        }}
        type="button"
        variant="secondary"
      >
        Apply custom gradient
      </OctantButton>
    </div>
  );
}

/** A colour to pick, with its name at the row's start. */
function ColorRow(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
}) {
  return (
    <label className="zen-appearance__row">
      <span className="zen-appearance__label">{props.label}</span>
      <OctantInput
        className="zen-appearance__swatch"
        onChange={(event) => props.onChange(event.currentTarget.value)}
        type="color"
        value={props.value}
      />
    </label>
  );
}

function SliderRow(props: {
  readonly label: string;
  readonly readout: string;
  readonly slider: ReactNode;
}) {
  return (
    <div className="zen-appearance__slider">
      <span className="zen-appearance__label">{props.label}</span>
      <span className="zen-appearance__readout">{props.readout}</span>
      {props.slider}
    </div>
  );
}
