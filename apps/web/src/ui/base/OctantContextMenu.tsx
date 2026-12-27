import { Fragment, useId, useState, type ReactNode } from "react";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "../shadcn/context-menu";
import { menuIconColumn } from "../shadcn/menu-row";
import { cn } from "../shadcn/utils";
import type { OctantMenuItem } from "./OctantMenu";

export interface OctantContextMenuProps {
  readonly items: ReadonlyArray<OctantMenuItem>;
  readonly onValueChange: (value: string) => void;
  readonly children: ReactNode;
  readonly triggerClassName?: string;
}

/**
 * Octant context-menu adapter: the same items a dropdown action menu offers,
 * opened from the pointer's context-menu gesture rather than a trigger button.
 */
export function OctantContextMenu(props: OctantContextMenuProps) {
  // The adapter owns its own root, so it is the only place that can see this
  // menu open and say so. Base UI does not set `aria-expanded` for a context
  // menu, and the trigger rendered here reaches every caller of it.
  const [open, setOpen] = useState(false);
  // An item's accessible name is its label alone. Base UI names an item from
  // its content, so a described item read as "Rename Change the thread's
  // title" — the same defect the dropdown adapter already names its parts to
  // avoid. `label` only steers typeahead; it does not name the item.
  const menuId = useId();
  const labelId = (index: number) => `${menuId}-item-${index}-label`;
  const descriptionId = (index: number) => `${menuId}-item-${index}-description`;
  // One icon column for every row when any row has an icon, so the words stand
  // on one edge.
  const hasIcons = props.items.some((item) => item.icon !== undefined);
  return (
    <ContextMenu
      onOpenChange={(next, details) => {
        // No items, no menu: a caller keeps one trigger whatever its menu
        // holds, and an empty list opens nothing on the web or the OS path.
        if (next && props.items.length === 0) {
          details.cancel();
          return;
        }
        setOpen(next);
      }}
    >
      <ContextMenuTrigger
        aria-expanded={open}
        className={cn(props.triggerClassName, "window-no-drag")}
      >
        {props.children}
      </ContextMenuTrigger>
      {/* No items, no popup: a caller keeps one trigger whatever its menu holds. */}
      {props.items.length === 0 ? null : (
        <ContextMenuContent>
          {props.items.map((item, index) => (
            <Fragment key={item.value}>
              {item.startsGroup === true ? <ContextMenuSeparator /> : null}
              <ContextMenuItem
                aria-labelledby={labelId(index)}
                {...(item.description === undefined
                  ? {}
                  : { "aria-describedby": descriptionId(index) })}
                closeOnClick
                label={item.label}
                {...(item.destructive === true ? { destructive: true } : {})}
                {...(item.disabled === true ? { disabled: true } : {})}
                onClick={() => {
                  if (item.disabled === true) return;
                  props.onValueChange(item.value);
                }}
              >
                {hasIcons ? (
                  <span aria-hidden="true" className={menuIconColumn}>
                    {item.icon}
                  </span>
                ) : null}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate" id={labelId(index)}>
                    {item.label}
                  </span>
                  {item.description === undefined ? null : (
                    <span
                      className="line-clamp-2 oct-menu-detail break-words"
                      id={descriptionId(index)}
                    >
                      {item.description}
                    </span>
                  )}
                </span>
              </ContextMenuItem>
            </Fragment>
          ))}
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}

export const OctantContextMenuRoot = ContextMenu;
export const OctantContextMenuTrigger = ContextMenuTrigger;
export const OctantContextMenuContent = ContextMenuContent;
export const OctantContextMenuGroup = ContextMenuGroup;
export const OctantContextMenuLabel = ContextMenuLabel;
export const OctantContextMenuItem = ContextMenuItem;
export const OctantContextMenuCheckboxItem = ContextMenuCheckboxItem;
export const OctantContextMenuSeparator = ContextMenuSeparator;
export const OctantContextMenuSub = ContextMenuSub;
export const OctantContextMenuSubTrigger = ContextMenuSubTrigger;
export const OctantContextMenuSubContent = ContextMenuSubContent;
