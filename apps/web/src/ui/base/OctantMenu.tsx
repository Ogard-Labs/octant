import type { ComponentProps, ReactNode, Ref } from "react";
import { Fragment, useCallback, useId, useRef } from "react";
import { OctantTooltip } from "./OctantTooltip";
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
import { closeOpenMenus } from "../shadcn/open-menus";
import { cn } from "../shadcn/utils";

export {
  closeOpenMenus,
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
  /** One quiet word beside the label, e.g. "Recommended". */
  readonly badge?: ReactNode;
  /** The line under the name: what the choice does, in a few words. */
  readonly description?: ReactNode;
  readonly disabled?: boolean;
  /** Leading semantic icon aligned with the choice's title line. */
  readonly icon?: ReactNode;
  readonly label: ReactNode;
  /** The danger ink for the leading icon of a higher-risk choice (Full access),
   *  the ink its label takes in the composer. It was ember, which now means a
   *  wait on the person and nothing else. */
  readonly tone?: "default" | "risk";
  readonly value: string;
}

/**
 * One choice of an `OctantMenuChoiceList`: optional leading icon, stacked name
 * (+ one quiet word) over its description, and a trailing check on the chosen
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
            props.tone === "risk"
              ? "text-(--oct-danger-fg)"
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
              <span className="shrink-0 text-[length:var(--oct-text-xs)] font-normal text-muted-foreground">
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
          // refusing Strict would otherwise stretch the Access menu to the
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
  /** A line above this item, where an action menu holds two kinds of action. */
  readonly startsGroup?: boolean;
  readonly value: string;
}

export interface OctantMenuAction {
  /** The quiet heading this action stands under, said once over the actions that share it. */
  readonly caption?: string;
  /** A line under the label: what the action does, or why it waits. */
  readonly description?: string;
  /** The danger ink, as on an item. */
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly icon?: ReactNode;
  readonly label: string;
  readonly onSelect: () => void;
  /** An action that is one choice of several: its row opens the list beside it. */
  readonly choices?: OctantMenuActionChoices;
  /** Actions of one kind behind one row, which opens them beside it. Its own `onSelect` is unused. */
  readonly rows?: ReadonlyArray<OctantMenuAction>;
  /** A line above this action, where it is of another kind than the one before it. */
  readonly startsGroup?: boolean;
}

export interface OctantMenuActionChoices {
  readonly value: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly onChange: (value: string) => void;
}

/** One row of an action menu: a plain action, or a list beside it. */
function ActionRow(props: { readonly action: OctantMenuAction; readonly hasIcons: boolean }) {
  const { action } = props;
  const { choices } = action;
  const id = useId();
  const disabled = action.disabled === true ? { disabled: true } : {};
  const words = (
    <>
      {props.hasIcons ? (
        <span aria-hidden="true" className={menuIconColumn}>
          {action.icon}
        </span>
      ) : null}
      {action.description === undefined ? (
        <span className="truncate">{action.label}</span>
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate" id={`${id}-label`}>
            {action.label}
          </span>
          <span className="oct-menu-detail" id={`${id}-description`}>
            {action.description}
          </span>
        </span>
      )}
    </>
  );
  if (action.rows !== undefined) {
    const { rows } = action;
    const rowsHaveIcons = rows.some((row) => row.icon !== undefined);
    return (
      <OctantMenuSub>
        <OctantMenuSubTrigger {...disabled}>{words}</OctantMenuSubTrigger>
        <OctantMenuSubPopup>
          {rows.map((row) => (
            <Fragment key={row.label}>
              {row.startsGroup === true ? <DropdownMenuSeparator /> : null}
              <ActionRow action={row} hasIcons={rowsHaveIcons} />
            </Fragment>
          ))}
        </OctantMenuSubPopup>
      </OctantMenuSub>
    );
  }
  if (choices !== undefined) {
    return (
      <OctantMenuSub>
        <OctantMenuSubTrigger {...disabled}>{words}</OctantMenuSubTrigger>
        <OctantMenuSubPopup>
          <DropdownMenuRadioGroup
            onValueChange={(value) => {
              if (typeof value === "string") choices.onChange(value);
            }}
            value={choices.value}
          >
            {choices.options.map((option) => (
              <DropdownMenuRadioItem closeOnClick key={option.id} value={option.id}>
                <span className="truncate">{option.label}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </OctantMenuSubPopup>
      </OctantMenuSub>
    );
  }
  return (
    <DropdownMenuItem
      {...(action.description === undefined
        ? {}
        : { "aria-labelledby": `${id}-label`, "aria-describedby": `${id}-description` })}
      {...(action.destructive === true ? { destructive: true } : {})}
      {...disabled}
      onClick={action.onSelect}
    >
      {words}
    </DropdownMenuItem>
  );
}

export interface OctantMenuProps {
  readonly align?: "start" | "end";
  /**
   * Moves the popup in from the aligned edge, for a trigger as wide as its
   * pane: a menu aligned to the pane's own edge left no room inside the
   * window's margin and was turned back to the start.
   */
  readonly alignOffset?: number;
  /**
   * Where the popup stands beside its trigger. Below by default; a row whose
   * menu would cover the values under it opens to its side instead.
   */
  readonly side?: "bottom" | "left";
  /** A distance, or how to find it from the popup's own side and height. */
  readonly sideOffset?: ComponentProps<typeof DropdownMenuPositioner>["sideOffset"];
  /**
   * What the popup stands beside when that is not its trigger, found from the
   * trigger when it opens: the row a small button ends, so the menu covers no
   * other row.
   */
  readonly beside?: (trigger: Element) => Element | null;
  readonly actions?: ReadonlyArray<OctantMenuAction>;
  readonly items: ReadonlyArray<OctantMenuItem>;
  /** The quiet heading over an action menu's items, where its actions stand under their own. */
  readonly itemsCaption?: string | undefined;
  /** The actions are of the items' own kind, so no line parts the two. */
  readonly actionsContinueItems?: boolean;
  readonly onValueChange: (value: string) => void;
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
  readonly triggerRef?: Ref<HTMLButtonElement>;
  /** A tooltip for a trigger whose words a narrow room can hide. */
  readonly triggerTitle?: string;
  readonly triggerTooltip?: string;
  readonly value: string;
  /** Action menus invoke every enabled item, including the current value. */
  readonly selectionMode?: "radio" | "action";
}

/** The actions under each caption, in the order the captions first appear. */
function actionGroups(actions: ReadonlyArray<OctantMenuAction>) {
  const groups = new Map<string | undefined, Array<OctantMenuAction>>();
  for (const action of actions) {
    const group = groups.get(action.caption);
    if (group === undefined) groups.set(action.caption, [action]);
    else group.push(action);
  }
  return [...groups];
}

/** Rows under a quiet heading that also names their group; without one, the rows alone. */
function CaptionedGroup(props: {
  readonly caption: string | undefined;
  readonly children: ReactNode;
}) {
  return props.caption === undefined ? (
    props.children
  ) : (
    <OctantMenuGroup>
      <OctantMenuGroupLabel>{props.caption}</OctantMenuGroupLabel>
      {props.children}
    </OctantMenuGroup>
  );
}

/** Octant menu adapter over the owned shadcn/Base UI DropdownMenu recipe. */
export function OctantMenu(props: OctantMenuProps) {
  // An item's accessible name is its label alone; the description is exposed
  // as a description. Naming from content ran the two together ("Work Work
  // with local files and documents") and left the Access menu unnamed in the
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
          <span className="line-clamp-2 oct-menu-detail break-words" id={descriptionId(index)}>
            {item.description}
          </span>
        )}
      </span>
    </>
  );
  const triggerNode = useRef<HTMLButtonElement>(null);
  const { triggerRef } = props;
  const holdTrigger = useCallback(
    (node: HTMLButtonElement | null) => {
      triggerNode.current = node;
      if (typeof triggerRef === "function") triggerRef(node);
      else if (triggerRef) triggerRef.current = node;
    },
    [triggerRef],
  );
  const besideTrigger = () => {
    const node = triggerNode.current;
    return node === null ? null : (props.beside?.(node) ?? node);
  };
  const trigger = (
    <DropdownMenuTrigger
      ref={holdTrigger}
      aria-label={props.triggerLabel}
      className={cn(props.triggerClassName ?? "octant-menu__trigger", "window-no-drag")}
      disabled={props.triggerDisabled === true}
      {...(props.triggerTitle === undefined ? {} : { title: props.triggerTitle })}
    >
      {props.trigger}
    </DropdownMenuTrigger>
  );
  return (
    <DropdownMenu>
      {props.triggerTooltip === undefined ? (
        trigger
      ) : (
        <OctantTooltip label={props.triggerTooltip}>{trigger}</OctantTooltip>
      )}
      <DropdownMenuPortal>
        <DropdownMenuPositioner
          align={props.align ?? "start"}
          {...(props.alignOffset === undefined ? {} : { alignOffset: props.alignOffset })}
          {...(props.side === undefined ? {} : { side: props.side })}
          {...(props.sideOffset === undefined ? {} : { sideOffset: props.sideOffset })}
          {...(props.beside === undefined ? {} : { anchor: besideTrigger })}
        >
          <DropdownMenuPopup className="window-no-drag">
            {props.selectionMode === "action" ? (
              <CaptionedGroup caption={props.itemsCaption}>
                {props.items.map((item, index) => (
                  <Fragment key={item.value}>
                    {item.startsGroup === true ? <DropdownMenuSeparator /> : null}
                    <DropdownMenuItem
                      aria-labelledby={labelId(index)}
                      {...(item.description === undefined
                        ? {}
                        : { "aria-describedby": descriptionId(index) })}
                      {...(item.destructive === true ? { destructive: true } : {})}
                      {...(item.disabled === true ? { disabled: true } : {})}
                      onClick={() => props.onValueChange(item.value)}
                    >
                      {itemBody(item, index)}
                    </DropdownMenuItem>
                  </Fragment>
                ))}
              </CaptionedGroup>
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
            {actionGroups(props.actions ?? []).map(([caption, actions], index) => (
              <Fragment key={caption ?? ""}>
                {caption === undefined &&
                (index > 0 || (props.items.length > 0 && props.actionsContinueItems !== true)) ? (
                  <DropdownMenuSeparator />
                ) : null}
                <CaptionedGroup caption={caption}>
                  {actions.map((action) => (
                    <Fragment key={action.label}>
                      {action.startsGroup === true ? <DropdownMenuSeparator /> : null}
                      <ActionRow action={action} hasIcons={hasIcons} />
                    </Fragment>
                  ))}
                </CaptionedGroup>
              </Fragment>
            ))}
          </DropdownMenuPopup>
        </DropdownMenuPositioner>
      </DropdownMenuPortal>
    </DropdownMenu>
  );
}
