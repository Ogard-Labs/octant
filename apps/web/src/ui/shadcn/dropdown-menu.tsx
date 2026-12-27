import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Check, ChevronRight } from "../icons";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ComponentProps,
  type MutableRefObject,
} from "react";
import { menuChoiceList, menuChoiceRow, menuGroupLabel, menuRow, menuSeparator } from "./menu-row";
import { useFloat } from "./float";
import { useOpenMenu } from "./open-menus";
import { cn } from "./utils";

/** Whether the open in progress came from the keyboard, set by the root, read by the popup. */
const OpenedByKeyboard = createContext<MutableRefObject<boolean> | undefined>(undefined);

export function DropdownMenu({
  onOpenChange,
  ...props
}: ComponentProps<typeof MenuPrimitive.Root>) {
  const openedByKeyboard = useRef(false);
  const { actionsRef, noteOpen } = useOpenMenu();
  return (
    <OpenedByKeyboard.Provider value={openedByKeyboard}>
      <MenuPrimitive.Root
        actionsRef={actionsRef}
        data-slot="dropdown-menu"
        onOpenChange={(open, details) => {
          noteOpen(open);
          const event = details.event;
          openedByKeyboard.current =
            open &&
            (event instanceof KeyboardEvent || (event instanceof MouseEvent && event.detail === 0));
          onOpenChange?.(open, details);
        }}
        {...props}
      />
    </OpenedByKeyboard.Provider>
  );
}

export function DropdownMenuTrigger({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Trigger>) {
  return (
    <MenuPrimitive.Trigger
      className={cn(
        "inline-flex cursor-default items-center justify-center rounded-md outline-none",
        className,
      )}
      data-slot="dropdown-menu-trigger"
      {...props}
    />
  );
}

/**
 * A menu opened from the keyboard lands on its first item. When the menu leads
 * with a choice, the current one is where a person expects to start (a select
 * does), so move there. ArrowUp opens on the last item on purpose and stays there.
 */
function useStartOnCheckedItem(popup: MutableRefObject<HTMLDivElement | null>) {
  const openedByKeyboard = useContext(OpenedByKeyboard);
  useEffect(() => {
    if (openedByKeyboard?.current !== true) return;
    let frame = 0;
    let tries = 0;
    const settle = () => {
      const root = popup.current;
      if (root === null) return;
      const items = Array.from(root.querySelectorAll<HTMLElement>('[role^="menuitem"]')).filter(
        (item) => !item.hasAttribute("data-disabled"),
      );
      // Only a menu that leads with its choices. A menu of filters or actions
      // that happens to hold a checked radio further down opens on its first item.
      if (items[0]?.getAttribute("role") !== "menuitemradio") return;
      const checked = items.find(
        (item) =>
          item.getAttribute("role") === "menuitemradio" &&
          item.getAttribute("aria-checked") === "true",
      );
      if (checked === undefined || document.activeElement === checked) return;
      if (document.activeElement === items[0]) {
        checked.focus();
        return;
      }
      if (tries++ < 10) frame = requestAnimationFrame(settle);
    };
    frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [openedByKeyboard, popup]);
}

export function DropdownMenuPopup({
  className,
  ref,
  ...props
}: ComponentProps<typeof MenuPrimitive.Popup>) {
  const popup = useRef<HTMLDivElement | null>(null);
  useStartOnCheckedItem(popup);
  return (
    <MenuPrimitive.Popup
      ref={(node) => {
        popup.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref !== null && ref !== undefined) ref.current = node;
      }}
      className={cn(
        "z-[var(--oct-z-popup)] max-h-(--available-height) min-w-[12rem] max-w-[min(var(--available-width),var(--oct-menu-max-w))] overflow-y-auto rounded-(--oct-radius-lg) bg-popover p-(--oct-menu-inset) text-popover-foreground shadow-[var(--octant-shadow-pop)] outline-none",
        className,
      )}
      data-slot="dropdown-menu-content"
      {...props}
      {...useFloat(props.children)}
    />
  );
}

const dropdownMenuItemClassName = cn(menuRow, "window-no-drag");

export function DropdownMenuPortal(props: ComponentProps<typeof MenuPrimitive.Portal>) {
  return <MenuPrimitive.Portal {...props} />;
}

export function DropdownMenuPositioner({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Positioner>) {
  return (
    <MenuPrimitive.Positioner
      align="start"
      className={cn("z-[var(--oct-z-popup)] outline-none window-no-drag", className)}
      side="bottom"
      sideOffset={4}
      {...props}
    />
  );
}

export function DropdownMenuGroup(props: ComponentProps<typeof MenuPrimitive.Group>) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

export function DropdownMenuGroupLabel({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.GroupLabel>) {
  return (
    <MenuPrimitive.GroupLabel
      className={cn(menuGroupLabel, className)}
      data-slot="dropdown-menu-group-label"
      {...props}
    />
  );
}

export function DropdownMenuItem({
  className,
  destructive = false,
  ...props
}: ComponentProps<typeof MenuPrimitive.Item> & { readonly destructive?: boolean }) {
  return (
    <MenuPrimitive.Item
      className={cn(dropdownMenuItemClassName, className)}
      closeOnClick
      {...(destructive ? { "data-destructive": "" } : {})}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Separator>) {
  return (
    <MenuPrimitive.Separator
      className={cn(menuSeparator, className)}
      data-slot="dropdown-menu-separator"
      {...props}
    />
  );
}

export function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.CheckboxItem>) {
  return (
    <MenuPrimitive.CheckboxItem
      className={cn(dropdownMenuItemClassName, className)}
      data-slot="dropdown-menu-checkbox-item"
      {...props}
    >
      {children}
      <MenuPrimitive.CheckboxItemIndicator className="octant-menu__indicator ml-auto text-foreground">
        <Check aria-hidden="true" size={16} />
      </MenuPrimitive.CheckboxItemIndicator>
    </MenuPrimitive.CheckboxItem>
  );
}

/**
 * A checkbox row drawn as a switch: the track and thumb stand where a check
 * would, and stay drawn when off. It keeps the checkbox item's semantics (a
 * `menuitemcheckbox` with `aria-checked`), since a menu has no switch item and
 * a switch nested in a menu item would be a control inside a control. The
 * indicator carries the item's `data-checked` and the switch's own slots, so
 * the switch rules in `octant.css` draw it as every other switch, in every
 * theme.
 */
export function DropdownMenuSwitchItem({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.CheckboxItem>) {
  return (
    <MenuPrimitive.CheckboxItem
      className={cn(dropdownMenuItemClassName, className)}
      data-slot="dropdown-menu-switch-item"
      {...props}
    >
      {children}
      {/* The 22px switch stands in the row's 4px padding, not on it: added
          to it, a one-line switch row stood 30px among 28px rows. A row with
          a second line keeps its 44px. */}
      <MenuPrimitive.CheckboxItemIndicator
        aria-hidden="true"
        className="octant-switch ml-auto -my-1 inline-flex shrink-0 items-center"
        data-slot="switch"
        keepMounted
      >
        <span className="block" data-slot="switch-thumb" />
      </MenuPrimitive.CheckboxItemIndicator>
    </MenuPrimitive.CheckboxItem>
  );
}

/** A radio group whose rows are `DropdownMenuChoiceItem`s on shared columns. */
export function DropdownMenuChoiceList({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.RadioGroup>) {
  return (
    <MenuPrimitive.RadioGroup
      className={cn(menuChoiceList, className)}
      data-slot="dropdown-menu-choice-list"
      {...props}
    />
  );
}

/** A radio row of a choice list: its children are the name and the description. */
export function DropdownMenuChoiceItem({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.RadioItem>) {
  return (
    <MenuPrimitive.RadioItem
      className={cn(dropdownMenuItemClassName, menuChoiceRow, className)}
      data-slot="dropdown-menu-choice-item"
      {...props}
    >
      {children}
      <MenuPrimitive.RadioItemIndicator className="octant-menu__indicator ml-auto mt-px self-start text-foreground">
        <Check aria-hidden="true" size={16} />
      </MenuPrimitive.RadioItemIndicator>
    </MenuPrimitive.RadioItem>
  );
}

export function DropdownMenuRadioGroup<Value>(props: MenuPrimitive.RadioGroup.Props<Value>) {
  return <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}

export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.RadioItem>) {
  return (
    <MenuPrimitive.RadioItem
      className={cn(dropdownMenuItemClassName, className)}
      data-slot="dropdown-menu-radio-item"
      {...props}
    >
      {children}
      <MenuPrimitive.RadioItemIndicator className="octant-menu__indicator ml-auto text-foreground">
        <Check aria-hidden="true" size={16} />
      </MenuPrimitive.RadioItemIndicator>
    </MenuPrimitive.RadioItem>
  );
}

export function DropdownMenuSub(props: ComponentProps<typeof MenuPrimitive.SubmenuRoot>) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />;
}

export function DropdownMenuSubTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.SubmenuTrigger>) {
  return (
    <MenuPrimitive.SubmenuTrigger
      className={cn(dropdownMenuItemClassName, className)}
      data-slot="dropdown-menu-sub-trigger"
      {...props}
    >
      {children}
      <ChevronRight aria-hidden="true" className="ml-auto" size={16} />
    </MenuPrimitive.SubmenuTrigger>
  );
}

export function DropdownMenuSubPopup({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Popup>) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        align="start"
        className="z-[var(--oct-z-popup)] outline-none window-no-drag"
        side="right"
        sideOffset={0}
      >
        {/* A submenu opens on its first item whatever opened the root menu. */}
        <OpenedByKeyboard.Provider value={undefined}>
          <DropdownMenuPopup className={cn("window-no-drag", className)} {...props} />
        </OpenedByKeyboard.Provider>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}
