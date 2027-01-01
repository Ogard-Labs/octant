import type { ActivityCardSource } from "@octant/contracts/code-home-activity";
import type { HomeSectionColumn, HomeSectionWidth } from "@octant/contracts/shell";
import type { HomeDropMark } from "@octant/domain";
import { useRef, useState, type ComponentProps, type DragEvent } from "react";
import { IconButton } from "../../shell/IconButton";
import { OctantButton } from "../../ui/base/OctantButton";
import {
  OctantMenuChoiceItem,
  OctantMenuChoiceList,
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
import { Eye, GripVertical } from "../../ui/icons";
import "./home-arrange.css";

/** What a section offers while the person arranges Home. */
export interface HomeSectionArrange {
  readonly column: HomeSectionColumn;
  /** Absent in the side column, which has one width. */
  readonly width?: HomeSectionWidthChoice | undefined;
  /** Absent for the first section of its column. */
  readonly onMoveEarlier?: (() => void) | undefined;
  /** Absent for the last section of its column. */
  readonly onMoveLater?: (() => void) | undefined;
  /** To the end of the other column. */
  readonly onMoveAcross: () => void;
  readonly onHide: () => void;
  /** The activity counts come from the person's GitHub account or from Octant's own record. */
  readonly source?: HomeActivitySourceChoice | undefined;
  readonly drag: HomeSectionDrag;
}

export interface HomeActivitySourceChoice {
  readonly value: ActivityCardSource;
  readonly onChange: (next: ActivityCardSource) => void;
}

export interface HomeSectionWidthChoice {
  readonly value: HomeSectionWidth;
  readonly onChange: (next: HomeSectionWidth) => void;
}

/** A section is picked up whole and dropped on the place of another, in either column, or beside it. */
export interface HomeSectionDrag {
  readonly dragging: boolean;
  /** Where the one picked up would land by this one: on a side of it, over or under it, or in its place. */
  readonly target: Exclude<HomeDropMark["at"], "end"> | undefined;
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
}

const SOURCES: ReadonlyArray<{ readonly id: ActivityCardSource; readonly label: string }> = [
  { id: "github", label: "Your GitHub account" },
  { id: "octant", label: "Recorded by Octant" },
];

const WIDTHS: ReadonlyArray<{ readonly id: HomeSectionWidth; readonly label: string }> = [
  { id: "full", label: "Full line" },
  { id: "half", label: "Half" },
  { id: "quarter", label: "Quarter" },
];

/**
 * How many sections a line holds where this one stands: four, two where the
 * page is too narrow for quarters, or one. The stylesheet decides it by the
 * column's own width and says it in one property, so the limits are kept once.
 * `alone` is for the main column once nothing is left beside it.
 */
export function homeLineHolds(within: Element, alone = false): number {
  const property = alone ? "--oct-home-line-alone" : "--oct-home-line";
  return Number(getComputedStyle(within).getPropertyValue(property)) || 4;
}

/** What a width is drawn as where the page is too narrow for it. */
function drawnAs(width: HomeSectionWidth, holds: number): string | undefined {
  if (width === "full" || holds >= 4 || (holds === 2 && width === "half")) return undefined;
  return holds === 2 ? "A half until the page is wider" : "A full line until the page is wider";
}

/**
 * Opens a menu as the mouse is let go rather than as it is pressed. A press in
 * a section's bar may be the start of a drag, and a menu opened on the press
 * held the pointer, so the drag moved nothing.
 */
function useMenuOnRelease(): {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger: Pick<ComponentProps<typeof OctantMenuTrigger>, "onClick" | "onMouseDown">;
} {
  const [open, setOpen] = useState(false);
  /** What letting go of the mouse does to the menu, decided as it is pressed. */
  const release = useRef<"open" | "close" | undefined>(undefined);
  return {
    open,
    onOpenChange: setOpen,
    trigger: {
      onClick: () => {
        if (release.current !== undefined) setOpen(release.current === "open");
        release.current = undefined;
      },
      onMouseDown: (event) => {
        event.preventBaseUIHandler();
        release.current = open ? "close" : "open";
      },
    },
  };
}

/**
 * The section's grip: the same moves a drag makes, for a keyboard or a person
 * who would rather not drag, as a pane's bar offers its moves in a menu. Where
 * the activity counts come from lives here too, since it is a choice about the
 * section. The moves say earlier and later, since the same order stands side by
 * side on a wide page and in one column on a narrow one.
 */
export function HomeSectionGrip(props: {
  readonly name: string | undefined;
  readonly arrange: HomeSectionArrange;
}) {
  const { arrange } = props;
  const label = `Arrange ${props.name ?? "this widget"}`;
  const { trigger, ...menu } = useMenuOnRelease();
  return (
    <OctantMenuRoot {...menu}>
      <OctantMenuTrigger
        {...trigger}
        render={
          <IconButton
            className="home-section__grip"
            data-home-section-grip=""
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
            <OctantMenuItem onClick={arrange.onMoveAcross}>
              {arrange.column === "main" ? "Move to the side column" : "Move to the main column"}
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

/** How wide the section is, in a word that opens the three choices. */
function HomeSectionWidthMenu(props: {
  readonly name: string | undefined;
  readonly width: HomeSectionWidthChoice;
}) {
  const { trigger, ...menu } = useMenuOnRelease();
  const button = useRef<HTMLButtonElement>(null);
  const label = `Width of ${props.name ?? "this widget"}`;
  const chosen = WIDTHS.find(({ id }) => id === props.width.value)?.label;
  const holds = menu.open && button.current !== null ? homeLineHolds(button.current) : 4;
  return (
    <OctantMenuRoot {...menu}>
      <span className="home-section__width">
        <OctantMenuTrigger
          {...trigger}
          ref={button}
          render={
            <OctantButton
              aria-label={`${label}: ${chosen ?? ""}`}
              size="sm"
              type="button"
              variant="ghost"
            >
              {chosen}
            </OctantButton>
          }
        />
      </span>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end">
          <OctantMenuPopup aria-label={label}>
            <OctantMenuChoiceList
              onValueChange={(value) => {
                const next = WIDTHS.find(({ id }) => id === value);
                if (next !== undefined) props.width.onChange(next.id);
              }}
              value={props.width.value}
            >
              {WIDTHS.map(({ id, label: words }) => (
                <OctantMenuChoiceItem
                  description={drawnAs(id, holds)}
                  key={id}
                  label={words}
                  value={id}
                />
              ))}
            </OctantMenuChoiceList>
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

/**
 * The heading's end while arranging, in the room a section's own control has:
 * the section's width, then Hide, or Remove in a word where the gallery has nothing to bring back. Hide
 * is drawn as an open eye, the section's own state: a crossed-out one on every
 * section read as a page with everything hidden already.
 */
export function HomeSectionEnd(props: {
  readonly name: string | undefined;
  readonly gone: boolean;
  readonly arrange: HomeSectionArrange;
}) {
  const { arrange, name } = props;
  return (
    <div className="home-section__controls">
      {arrange.width === undefined ? null : (
        <HomeSectionWidthMenu name={name} width={arrange.width} />
      )}
      {props.gone ? (
        <OctantButton
          aria-label="Remove this widget"
          onClick={arrange.onHide}
          size="sm"
          type="button"
          variant="ghost"
        >
          Remove
        </OctantButton>
      ) : (
        <IconButton
          icon={Eye}
          label={`Hide ${name ?? "this widget"}`}
          onClick={arrange.onHide}
          type="button"
        />
      )}
    </div>
  );
}
