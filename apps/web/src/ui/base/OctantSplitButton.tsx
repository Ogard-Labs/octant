import type { ReactNode } from "react";
import { OctantTooltip } from "./OctantTooltip";
import { ChevronDown } from "../icons";
import { cn } from "../shadcn/utils";
import { OctantButton, octantButtonClassName } from "./OctantButton";
import { OctantMenu, type OctantMenuProps } from "./OctantMenu";

export interface OctantSplitButtonProps {
  /** The group's name: what both halves are for. */
  readonly groupLabel: string;
  /** The main half's content: the default action, named in words. */
  readonly children: ReactNode;
  /** Compact actions use a glyph and carry the same name in a tooltip. */
  readonly iconAction?: {
    readonly label: string;
    readonly shortcut?: string | undefined;
    readonly navigationId?: string | undefined;
  };
  readonly onClick: () => void;
  /** The chevron half's menu: the other choices, each acted on when chosen. */
  /** `align: "end"` lines the menu up with the trigger's end, for a button on a content edge. */
  readonly menu: Pick<
    OctantMenuProps,
    "align" | "items" | "onValueChange" | "triggerLabel" | "value"
  >;
  /** Placement of the group in its feature. */
  readonly className?: string;
  /** Placement of the main half's content (gap, alignment); never its paint. */
  readonly actionClassName?: string;
}

/**
 * A default action and a chevron menu of the others, drawn as one outline
 * control: both halves take the button recipe's one height, the chevron's
 * hairline overlaps the action's so the seam is a single straight line, and
 * only the outside corners are rounded.
 */
export function OctantSplitButton(props: OctantSplitButtonProps) {
  const action = (
    <OctantButton
      aria-label={props.iconAction?.label}
      data-navigation-id={props.iconAction?.navigationId}
      className={cn(
        "min-w-0 flex-1 rounded-e-none",
        !props.iconAction && "justify-start",
        props.actionClassName,
      )}
      onClick={props.onClick}
      size={props.iconAction ? "icon" : "default"}
      type="button"
      variant="secondary"
    >
      {props.children}
    </OctantButton>
  );
  return (
    <div
      aria-label={props.groupLabel}
      className={cn("octant-split-button flex min-w-0", props.className)}
      role="group"
    >
      {props.iconAction === undefined ? (
        action
      ) : (
        <OctantTooltip label={props.iconAction.label} shortcut={props.iconAction.shortcut}>
          {action}
        </OctantTooltip>
      )}
      <OctantMenu
        {...(props.menu.align === undefined ? {} : { align: props.menu.align })}
        items={props.menu.items}
        onValueChange={props.menu.onValueChange}
        selectionMode="action"
        trigger={<ChevronDown aria-hidden="true" size={16} />}
        triggerClassName={cn(
          octantButtonClassName({ variant: "secondary", size: "icon" }),
          "ms-px rounded-s-none",
        )}
        triggerLabel={props.menu.triggerLabel}
        value={props.menu.value}
      />
    </div>
  );
}
