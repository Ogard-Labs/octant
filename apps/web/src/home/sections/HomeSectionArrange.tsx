import type { ActivityCardSource } from "@octant/contracts/code-home-activity";
import type { HomeSectionColumn } from "@octant/contracts/shell";
import { useRef, useState, type DragEvent } from "react";
import { IconButton } from "../../shell/IconButton";
import { OctantButton } from "../../ui/base/OctantButton";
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
import { Eye, GripVertical } from "../../ui/icons";
import "./home-arrange.css";

/** What a section offers while the person arranges Home. */
export interface HomeSectionArrange {
  readonly column: HomeSectionColumn;
  /** Absent for the first section of its column. */
  readonly onMoveUp?: (() => void) | undefined;
  /** Absent for the last section of its column. */
  readonly onMoveDown?: (() => void) | undefined;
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

/** A section is picked up whole and dropped on the one whose place it takes, in either column. */
export interface HomeSectionDrag {
  readonly dragging: boolean;
  /** The section the one picked up would take the place of. */
  readonly target: boolean;
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
}

const SOURCES: ReadonlyArray<{ readonly id: ActivityCardSource; readonly label: string }> = [
  { id: "github", label: "Your GitHub account" },
  { id: "octant", label: "Recorded by Octant" },
];

/**
 * The section's grip: the same moves a drag makes, for a keyboard or a person
 * who would rather not drag, as a pane's bar offers its moves in a menu. Where
 * the activity counts come from lives here too, since it is a choice about the
 * section. A press may be the start of a drag, so the menu waits for the
 * release; opened on the press, it held the pointer and the drag moved nothing.
 */
export function HomeSectionGrip(props: {
  readonly name: string | undefined;
  readonly arrange: HomeSectionArrange;
}) {
  const { arrange } = props;
  const label = `Arrange ${props.name ?? "this widget"}`;
  const [open, setOpen] = useState(false);
  /** What letting go of the mouse does to the menu, decided as it is pressed. */
  const release = useRef<"open" | "close" | undefined>(undefined);
  return (
    <OctantMenuRoot onOpenChange={setOpen} open={open}>
      <OctantMenuTrigger
        onClick={() => {
          if (release.current !== undefined) setOpen(release.current === "open");
          release.current = undefined;
        }}
        onMouseDown={(event) => {
          event.preventBaseUIHandler();
          release.current = open ? "close" : "open";
        }}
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
              disabled={arrange.onMoveUp === undefined}
              onClick={() => arrange.onMoveUp?.()}
            >
              Move up
            </OctantMenuItem>
            <OctantMenuItem
              disabled={arrange.onMoveDown === undefined}
              onClick={() => arrange.onMoveDown?.()}
            >
              Move down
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

/**
 * The heading's end while arranging, in the room a section's own control has:
 * Hide, or Remove in a word where the gallery has nothing to bring back. Hide
 * is drawn as an open eye, the section's own state: a crossed-out one on every
 * section read as a page with everything hidden already.
 */
export function HomeSectionEnd(props: {
  readonly name: string | undefined;
  readonly gone: boolean;
  readonly arrange: HomeSectionArrange;
}) {
  if (props.gone) {
    return (
      <OctantButton
        aria-label="Remove this widget"
        className="home-section__hide"
        onClick={props.arrange.onHide}
        size="sm"
        type="button"
        variant="ghost"
      >
        Remove
      </OctantButton>
    );
  }
  return (
    <IconButton
      className="home-section__hide"
      icon={Eye}
      label={`Hide ${props.name ?? "this widget"}`}
      onClick={props.arrange.onHide}
      type="button"
    />
  );
}
