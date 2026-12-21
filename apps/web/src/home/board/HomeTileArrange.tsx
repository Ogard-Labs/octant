import type { ActivityCardSource } from "@octant/contracts/code-home-activity";
import type { HomeWidgetSize } from "@octant/contracts/home-widgets";
import { HOME_TILE_GEOMETRY } from "@octant/domain/home-board";
import type { DragEvent } from "react";
import { IconButton } from "../../shell/IconButton";
import {
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuTrigger,
} from "../../ui/base/OctantMenu";
import { OctantButton } from "../../ui/base/OctantButton";
import { ChevronDown, GripVertical, X } from "../../ui/icons";
import "./home-arrange.css";

/** What a tile offers while the person arranges the board. */
export interface HomeTileArrange {
  /** The sizes the widget offers; a widget this window cannot fill keeps the size it has. */
  readonly sizes: ReadonlyArray<HomeWidgetSize>;
  readonly onResize: (size: HomeWidgetSize) => void;
  readonly onRemove: () => void;
  /** Absent for the first tile. */
  readonly onMoveEarlier?: (() => void) | undefined;
  /** Absent for the last tile. */
  readonly onMoveLater?: (() => void) | undefined;
  /** This week's figures come from the person's GitHub account or from Octant's own record. */
  readonly source?: HomeActivitySourceChoice | undefined;
  readonly drag: HomeTileDrag;
}

export interface HomeActivitySourceChoice {
  readonly value: ActivityCardSource;
  readonly onChange: (next: ActivityCardSource) => void;
}

/** A tile is picked up whole and dropped on the tile whose place it takes. */
export interface HomeTileDrag {
  readonly dragging: boolean;
  /** The tile the one picked up would take the place of. */
  readonly target: boolean;
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
}

export const SIZE_NAMES: { readonly [Size in HomeWidgetSize]: string } = {
  small: "Small",
  wide: "Wide",
  large: "Large",
};

export function widgetSizeLabel(size: HomeWidgetSize) {
  const { columns, rows } = HOME_TILE_GEOMETRY[size];
  return `${SIZE_NAMES[size]} · ${columns} × ${rows}`;
}

const SIZE_ORDER: ReadonlyArray<HomeWidgetSize> = ["small", "wide", "large"];

const SOURCES: ReadonlyArray<{ readonly id: ActivityCardSource; readonly label: string }> = [
  { id: "github", label: "Your GitHub account" },
  { id: "octant", label: "Recorded by Octant" },
];

/**
 * The tile's grip: the same moves a drag makes, for a keyboard or a person
 * who would rather not drag, as a pane's bar offers its moves in a menu. This
 * week's history source lives here too, since it is a choice about the tile.
 */
export function HomeTileGrip(props: { readonly name: string; readonly arrange: HomeTileArrange }) {
  const { arrange } = props;
  const label = `Arrange ${props.name}`;
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger
        render={
          <IconButton
            className="home-tile__grip"
            data-home-tile-grip=""
            icon={GripVertical}
            label={label}
            type="button"
          />
        }
      />
      <OctantMenuPortal>
        <OctantMenuPositioner align="start">
          <OctantMenuPopup aria-label={label}>
            <OctantMenuItem
              disabled={arrange.onMoveEarlier === undefined}
              onClick={() => arrange.onMoveEarlier?.()}
            >
              Move earlier
            </OctantMenuItem>
            <OctantMenuItem
              disabled={arrange.onMoveLater === undefined}
              onClick={() => arrange.onMoveLater?.()}
            >
              Move later
            </OctantMenuItem>
            {arrange.source === undefined ? null : (
              <>
                <OctantMenuSeparator />
                <OctantMenuGroup>
                  <OctantMenuGroupLabel>History from</OctantMenuGroupLabel>
                  <OctantMenuRadioGroup
                    onValueChange={(value) => {
                      const chosen = SOURCES.find((source) => source.id === value);
                      if (chosen !== undefined) arrange.source?.onChange(chosen.id);
                    }}
                    value={arrange.source.value}
                  >
                    {SOURCES.map((source) => (
                      <OctantMenuRadioItem closeOnClick key={source.id} value={source.id}>
                        {source.label}
                      </OctantMenuRadioItem>
                    ))}
                  </OctantMenuRadioGroup>
                </OctantMenuGroup>
              </>
            )}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

/**
 * The head's end while arranging: the size, as one menu, then Remove. The
 * menu keeps every tile's head on one line: a tray of words fitted the head
 * of a Wide tile and took a second line on a Small one, so the size stood in
 * two places across one board and the second line cut the Small tile's rows.
 */
export function HomeTileArrangeEnd(props: {
  readonly name: string;
  readonly size: HomeWidgetSize;
  readonly arrange: HomeTileArrange;
}) {
  const { arrange } = props;
  const sizes = SIZE_ORDER.filter((size) => arrange.sizes.includes(size));
  return (
    <>
      {sizes.length < 2 ? null : (
        <div className="home-tile__resize">
          <OctantMenuRoot>
            <OctantMenuTrigger
              aria-label={`Size of ${props.name}: ${SIZE_NAMES[props.size]}`}
              render={<OctantButton className="home-tile__size" size="sm" variant="ghost" />}
            >
              <span className="home-tile__size-name">{SIZE_NAMES[props.size]}</span>
              <ChevronDown aria-hidden="true" size={12} />
            </OctantMenuTrigger>
            <OctantMenuPortal>
              <OctantMenuPositioner align="end">
                <OctantMenuPopup aria-label={`Size of ${props.name}`}>
                  <OctantMenuRadioGroup
                    onValueChange={(value) => {
                      const chosen = sizes.find((size) => size === value);
                      if (chosen !== undefined && chosen !== props.size) arrange.onResize(chosen);
                    }}
                    value={props.size}
                  >
                    {sizes.map((size) => (
                      <OctantMenuRadioItem closeOnClick key={size} value={size}>
                        {widgetSizeLabel(size)}
                      </OctantMenuRadioItem>
                    ))}
                  </OctantMenuRadioGroup>
                </OctantMenuPopup>
              </OctantMenuPositioner>
            </OctantMenuPortal>
          </OctantMenuRoot>
          {/* Said for a screen reader as the size changes. */}
          <output className="sr-only">{widgetSizeLabel(props.size)}</output>
        </div>
      )}
      <IconButton
        className="home-tile__remove"
        icon={X}
        label={`Remove ${props.name}`}
        onClick={arrange.onRemove}
        type="button"
      />
    </>
  );
}
