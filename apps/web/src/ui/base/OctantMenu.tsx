import type { ReactNode } from "react";
import { useId, useRef } from "react";
import {
  DropdownMenu,
  DropdownMenuChoiceItem,
  DropdownMenuItem,
  DropdownMenuPopup,
  DropdownMenuPortal,
  DropdownMenuPositioner,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSwitchItem,
  DropdownMenuTrigger,
} from "../shadcn/dropdown-menu";
import {
  DropdownMenu as OctantMenuRoot,
  DropdownMenuCheckboxItem as OctantMenuCheckboxItem,
  DropdownMenuChoiceList as OctantMenuChoiceList,
  DropdownMenuGroup as OctantMenuGroup,
  DropdownMenuGroupLabel as OctantMenuGroupLabel,
  DropdownMenuItem as OctantMenuItem,
  DropdownMenuPopup as OctantMenuPopup,
  DropdownMenuPortal as OctantMenuPortal,
  DropdownMenuPositioner as OctantMenuPositioner,
  DropdownMenuRadioGroup as OctantMenuRadioGroup,
  DropdownMenuRadioItem as OctantMenuRadioItem,
  DropdownMenuSeparator as OctantMenuSeparator,
  DropdownMenuSub as OctantMenuSub,
  DropdownMenuSubPopup as OctantMenuSubPopup,
  DropdownMenuSubTrigger as OctantMenuSubTrigger,
  DropdownMenuTrigger as OctantMenuTrigger,
} from "../shadcn/dropdown-menu";
import { menuIconColumn } from "../shadcn/menu-row";
import { cn } from "../shadcn/utils";

export {
  OctantMenuRoot,
  OctantMenuCheckboxItem,
  OctantMenuChoiceList,
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuSeparator,
  OctantMenuSub,
  OctantMenuSubPopup,
  OctantMenuSubTrigger,
  OctantMenuTrigger,
};

export interface OctantMenuChoiceItemProps {
  /** Quiet pill badge beside the label, e.g. "Recommended". */
  readonly badge?: ReactNode;
  /** The line under the name: what the choice does, in a few words. */
  readonly description?: ReactNode;
  readonly disabled?: boolean;
  /** Leading semantic icon aligned with the choice's title line. */
  readonly icon?: ReactNode;
  readonly label: ReactNode;
  /** Warning tint for the leading icon on higher-risk choices (e.g. Full access). */
  readonly tone?: "default" | "warning";
  readonly value: string;
}

/**
 * One choice of an `OctantMenuChoiceList`: optional leading icon, stacked name
 * (+ optional badge) over its description, and a trailing check on the chosen
 * item. Picking it closes the menu and returns focus to the trigger.
 */
export function OctantMenuChoiceItem(props: OctantMenuChoiceItemProps) {
  const id = useId();
  return (
    <DropdownMenuChoiceItem
      aria-labelledby={`${id}-label`}
      {...(props.description === undefined ? {} : { "aria-describedby": `${id}-description` })}
      closeOnClick
      disabled={props.disabled === true}
      value={props.value}
    >
      {props.icon === undefined ? null : (
        <span
          aria-hidden="true"
          className={cn(
            menuIconColumn,
            "mt-px",
            props.tone === "warning"
              ? "text-(--oct-warn-fg)"
              : "text-muted-foreground group-data-[checked]:text-foreground",
          )}
        >
          {props.icon}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="inline-flex min-w-0 items-center gap-2 font-medium" id={`${id}-label`}>
          <span className="truncate">{props.label}</span>
          {props.badge === undefined ? null : (
            <>
              {" "}
              <span className="inline-flex shrink-0 items-center rounded-sm bg-(--oct-fill-3) px-1 py-px text-[length:var(--oct-text-2xs)] font-medium leading-none text-muted-foreground">
                {props.badge}
              </span>
            </>
          )}
        </span>
        {props.description === undefined ? null : (
          <span className="oct-menu-detail whitespace-normal leading-snug" id={`${id}-description`}>
            {props.description}
          </span>
        )}
      </span>
    </DropdownMenuChoiceItem>
  );
}

export interface OctantMenuSwitchItemProps {
  readonly checked: boolean;
  /** One line under the label, such as where the value comes from. */
  readonly description?: ReactNode;
  readonly disabled?: boolean;
  readonly label: ReactNode;
  readonly onCheckedChange: (checked: boolean) => void;
}

/**
 * A setting that is on or off, drawn as a switch at the row's end with an
 * optional line under its label. It is a `menuitemcheckbox`: Space, Enter or
 * a click turns it over and the menu stays open. Its accessible name is the
 * label alone.
 */
export function OctantMenuSwitchItem(props: OctantMenuSwitchItemProps) {
  const id = useId();
  return (
    <DropdownMenuSwitchItem
      aria-labelledby={`${id}-label`}
      {...(props.description === undefined ? {} : { "aria-describedby": `${id}-description` })}
      checked={props.checked}
      disabled={props.disabled === true}
      onCheckedChange={(checked) => props.onCheckedChange(checked)}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span id={`${id}-label`}>{props.label}</span>
        {props.description === undefined ? null : (
          // The line wraps at the width the menu's other rows set rather
          // than widening the menu: a provider's one-sentence reason for
          // refusing Strict would otherwise stretch the mode menu to the
          // composer's width.
          <span className="oct-menu-detail [contain:inline-size]" id={`${id}-description`}>
            {props.description}
          </span>
        )}
      </span>
    </DropdownMenuSwitchItem>
  );
}

export interface OctantMenuItem {
  readonly description?: string;
  /**
   * Draws the label and icon in the danger ink (an action that discards or
   * archives). It changes how the row looks, not what it does; a radio choice
   * has no destructive form.
   */
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly icon?: ReactNode;
  readonly label: string;
  readonly value: string;
}

export interface OctantMenuAction {
  /** The danger ink, as on an item. */
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly icon?: ReactNode;
  readonly label: string;
  readonly onSelect: () => void;
}

export interface OctantMenuProps {
  readonly actions?: ReadonlyArray<OctantMenuAction>;
  readonly items: ReadonlyArray<OctantMenuItem>;
  readonly onValueChange: (value: string) => void;
  /**
   * An action menu that offers a variant of an item under Shift (Shift on
   * Screenshot records instead) takes its choices here, with the modifier,
   * in place of `onValueChange`.
   */
  readonly onActionChosen?: (value: string, modifiers: { readonly shiftKey: boolean }) => void;
  readonly trigger: ReactNode;
  /**
   * Replaces `octant-menu__trigger` rather than adding to it: the caller's
   * recipe and the default style the same properties, and stylesheet order
   * would otherwise decide which one wins.
   */
  readonly triggerClassName?: string;
  /** A trigger that cannot open right now, such as a composer that is already sending. */
  readonly triggerDisabled?: boolean;
  readonly triggerLabel: string;
  /** A tooltip for a trigger whose words a narrow room can hide. */
  readonly triggerTitle?: string;
  readonly value: string;
  /** Action menus invoke every enabled item, including the current value. */
  readonly selectionMode?: "radio" | "action";
}

/** Octant menu adapter over the owned shadcn/Base UI DropdownMenu recipe. */
export function OctantMenu(props: OctantMenuProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  // An item's accessible name is its label alone; the description is exposed
  // as a description. Naming from content ran the two together ("Work Work
  // with local files and documents") and left the mode menu unnamed in the
  // shell's accessibility tree.
  const menuId = useId();
  const labelId = (index: number) => `${menuId}-item-${index}-label`;
  const descriptionId = (index: number) => `${menuId}-item-${index}-description`;
  // A menu where any row has an icon reserves the column for all of them, so
  // the words stand on one edge; a menu with none keeps them on the popup's own
  // inset.
  const hasIcons =
    props.items.some((item) => item.icon !== undefined) ||
    (props.actions ?? []).some((action) => action.icon !== undefined);
  const itemBody = (item: OctantMenuItem, index: number) => (
    <>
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
          <span className="truncate oct-menu-detail" id={descriptionId(index)}>
            {item.description}
          </span>
        )}
      </span>
    </>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={props.triggerLabel}
        className={cn(props.triggerClassName ?? "octant-menu__trigger", "window-no-drag")}
        disabled={props.triggerDisabled === true}
        ref={triggerRef}
        {...(props.triggerTitle === undefined ? {} : { title: props.triggerTitle })}
      >
        {props.trigger}
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuPositioner>
          <DropdownMenuPopup className="window-no-drag" finalFocus={triggerRef}>
            {props.selectionMode === "action" ? (
              props.items.map((item, index) => (
                <DropdownMenuItem
                  aria-labelledby={labelId(index)}
                  {...(item.description === undefined
                    ? {}
                    : { "aria-describedby": descriptionId(index) })}
                  key={item.value}
                  {...(item.destructive === true ? { destructive: true } : {})}
                  {...(item.disabled === true ? { disabled: true } : {})}
                  onClick={(event) =>
                    props.onActionChosen === undefined
                      ? props.onValueChange(item.value)
                      : props.onActionChosen(item.value, { shiftKey: event.shiftKey })
                  }
                >
                  {itemBody(item, index)}
                </DropdownMenuItem>
              ))
            ) : (
              <DropdownMenuRadioGroup
                onValueChange={(value) => {
                  if (
                    typeof value === "string" &&
                    props.items.some((item) => item.value === value && item.disabled !== true)
                  ) {
                    props.onValueChange(value);
                  }
                }}
                value={props.value}
              >
                {props.items.map((item, index) => (
                  <DropdownMenuRadioItem
                    aria-labelledby={labelId(index)}
                    {...(item.description === undefined
                      ? {}
                      : { "aria-describedby": descriptionId(index) })}
                    // The recipe leaves this to the caller; without it a radio
                    // choice leaves the menu open and focus never returns to
                    // the trigger.
                    closeOnClick
                    key={item.value}
                    label={item.label}
                    {...(item.disabled === true ? { disabled: true } : {})}
                    value={item.value}
                  >
                    {itemBody(item, index)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            )}
            {props.actions === undefined || props.actions.length === 0 ? null : (
              <>
                <DropdownMenuSeparator />
                {props.actions.map((action) => (
                  <DropdownMenuItem
                    key={action.label}
                    {...(action.destructive === true ? { destructive: true } : {})}
                    {...(action.disabled === true ? { disabled: true } : {})}
                    onClick={action.onSelect}
                  >
                    {hasIcons ? (
                      <span aria-hidden="true" className={menuIconColumn}>
                        {action.icon}
                      </span>
                    ) : null}
                    <span className="truncate">{action.label}</span>
                  </DropdownMenuItem>
                ))}
              </>
            )}
          </DropdownMenuPopup>
        </DropdownMenuPositioner>
      </DropdownMenuPortal>
    </DropdownMenu>
  );
}
