import type { ReactNode } from "react";
import { ChevronDown } from "../icons";
import { cn } from "../shadcn/utils";
import { OctantButton, octantButtonClassName } from "./OctantButton";
import { OctantMenu, type OctantMenuProps } from "./OctantMenu";

export interface OctantSplitButtonProps {
  /** The group's name: what both halves are for. */
  readonly groupLabel: string;
  /** The main half's content: the default action, named in words. */
  readonly children: ReactNode;
  readonly onClick: () => void;
  /** The chevron half's menu: the other choices, each acted on when chosen. */
  readonly menu: Pick<OctantMenuProps, "items" | "onValueChange" | "triggerLabel" | "value">;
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
  return (
    <div
      aria-label={props.groupLabel}
      className={cn("octant-split-button flex min-w-0", props.className)}
      role="group"
    >
      <OctantButton
        className={cn("min-w-0 flex-1 justify-start rounded-e-none", props.actionClassName)}
        onClick={props.onClick}
        type="button"
        variant="outline"
      >
        {props.children}
      </OctantButton>
      <OctantMenu
        items={props.menu.items}
        onValueChange={props.menu.onValueChange}
        selectionMode="action"
        trigger={<ChevronDown aria-hidden="true" size={16} />}
        triggerClassName={cn(
          octantButtonClassName({ variant: "outline", size: "icon" }),
          "-ms-px rounded-s-none",
        )}
        triggerLabel={props.menu.triggerLabel}
        value={props.menu.value}
      />
    </div>
  );
}
