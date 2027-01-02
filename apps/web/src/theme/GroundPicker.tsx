import type { ResolvedAppBackground } from "@octant/domain";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { OctantTabs, OctantTabsList, OctantTabsPanel, OctantTabsTab } from "../ui/base/OctantTabs";
import { Plus } from "../ui/icons";
import { AppBackdrop } from "./AppBackdrop";
import type { BuiltinPicture } from "./groundChoices";
import { NO_PHOTO } from "./noPhoto";
import { useLightScheme } from "./useLightScheme";
import "../styles/ground-tiles.css";

export interface GroundKind<Kind extends string> {
  readonly id: Kind;
  readonly label: string;
  readonly tiles: ReactNode;
}

/** The one choice that is no picture, such as a plain page, pressed while it is in use. */
export function PlainGround(props: {
  readonly label: string;
  readonly chosen: boolean;
  readonly onChoose: () => void;
}) {
  return (
    <OctantButton
      aria-pressed={props.chosen}
      onClick={() => {
        if (!props.chosen) props.onChoose();
      }}
      type="button"
      variant={props.chosen ? "secondary" : "ghost"}
    >
      {props.label}
    </OctantButton>
  );
}

/**
 * Backgrounds to choose from, a kind at a time, in Settings and in a Zen space.
 * Looking through a kind changes nothing: a tile does, or the one choice that is
 * no picture.
 */
export function GroundPicker<Kind extends string>(props: {
  /** What the row of kinds is called for a screen reader. */
  readonly label: string;
  readonly kinds: readonly [GroundKind<Kind>, ...ReadonlyArray<GroundKind<Kind>>];
  /** The kind the background in use is of, or undefined while none of them holds it. */
  readonly inUse: Kind | undefined;
  /** The choice that is no picture, where the row of kinds has room for it at its end. */
  readonly plain?: ReactNode;
}) {
  const { inUse, kinds } = props;
  const [open, setOpen] = useState<Kind>(inUse ?? kinds[0].id);
  const amongTiles = useRef(false);
  // A background chosen elsewhere, or brought back by Undo, is shown among its own. One
  // that is refused leaves a person where they pressed it, to choose another there.
  useEffect(() => {
    if (inUse !== undefined && !amongTiles.current) setOpen(inUse);
  }, [inUse]);
  return (
    <OctantTabs
      className="ground-picker"
      onValueChange={(next) => {
        const kind = kinds.find(({ id }) => id === next);
        if (kind !== undefined) setOpen(kind.id);
      }}
      value={open}
    >
      <div className="ground-picker__kinds">
        <OctantTabsList aria-label={props.label}>
          {kinds.map(({ id, label }) => (
            <OctantTabsTab key={id} value={id}>
              {label}
            </OctantTabsTab>
          ))}
        </OctantTabsList>
        {props.plain}
      </div>
      {kinds.map(({ id, tiles }) => (
        <OctantTabsPanel
          className="ground-picker__tiles"
          key={id}
          onBlur={() => {
            amongTiles.current = false;
          }}
          onFocus={() => {
            amongTiles.current = true;
          }}
          value={id}
        >
          {tiles}
        </OctantTabsPanel>
      ))}
    </OctantTabs>
  );
}

/**
 * False for the one step in which tiles come or go. A radio group finds the tile Tab
 * lands on when one is marked, among the tiles it has by then, so the mark is put on
 * again in the step after a person's own photo has joined the others or left them.
 */
export function useTilesInPlace(tiles: unknown): boolean {
  const [inPlace, setInPlace] = useState(tiles);
  useLayoutEffect(() => setInPlace(tiles), [tiles]);
  return inPlace === tiles;
}

/** One background to choose, by what it looks like and its name under it. */
export function GroundTile(props: {
  readonly value: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <OctantRadioGroupItem
      aria-label={props.label}
      className="ground-tile"
      value={props.value}
      variant="bare"
    >
      <span aria-hidden="true" className="ground-tile__page" data-octant-ground-sample>
        {props.children}
      </span>
      <span aria-hidden="true" className="ground-tile__label">
        {props.label}
      </span>
    </OctantRadioGroupItem>
  );
}

/** A tile is about a tenth of a start screen, so its cells are drawn finer. */
const TILE_CELL = 2;

/**
 * A drawn background, small, by the renderer that draws it behind Octant. It
 * holds one frame, whole and at full strength: pictures side by side are there
 * to tell apart.
 */
export function DrawnTile(props: {
  readonly value: string;
  readonly label: string;
  readonly ground: ResolvedAppBackground;
}) {
  const { ground, label, value } = props;
  return (
    <GroundTile label={label} value={value}>
      <AppBackdrop
        fetcher={NO_PHOTO}
        placement="sample"
        resolved={
          ground.landscape === undefined
            ? { ...ground, effect: { ...ground.effect, cell: TILE_CELL } }
            : { ...ground, landscape: { ...ground.landscape, strength: 1 } }
        }
      />
    </GroundTile>
  );
}

/** One of Octant's own pictures, in the print the window's scheme shows. */
export function PictureTile({ picture }: { readonly picture: BuiltinPicture }) {
  const light = useLightScheme();
  return (
    <GroundTile label={picture.title} value={picture.id}>
      <img
        alt=""
        className="ground-tile__picture"
        loading="lazy"
        src={light ? picture.lightSrc : picture.src}
      />
    </GroundTile>
  );
}

/** Opens the file picker, from a tile of its own ahead of the pictures. */
export function AddPictureTile(props: {
  readonly accept: string;
  /** What the file picker is called for a screen reader. */
  readonly inputLabel: string;
  /** It keeps the focus meanwhile, as when the photo picked from it is on its way. */
  readonly disabled: boolean;
  readonly onPick: (file: File) => void;
  readonly ref?: Ref<HTMLButtonElement>;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <OctantButton
        className="ground-tile ground-tile--add"
        disabled={props.disabled}
        focusableWhenDisabled
        onClick={() => input.current?.click()}
        ref={props.ref}
        type="button"
        variant="bare"
      >
        <span aria-hidden="true" className="ground-tile__page">
          <Plus size={16} />
        </span>
        <span className="ground-tile__label">Add your own</span>
      </OctantButton>
      {/* ui-boundary-exception: native-file-input */}
      <input
        accept={props.accept}
        aria-label={props.inputLabel}
        className="ground-picker__file"
        disabled={props.disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file !== undefined) props.onPick(file);
        }}
        ref={input}
        tabIndex={-1}
        type="file"
      />
    </>
  );
}
