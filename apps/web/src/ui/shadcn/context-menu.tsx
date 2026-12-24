import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { Check, ChevronRight } from "../icons";
import type { ComponentProps } from "react";
import { menuGroupLabel, menuRow, menuSeparator } from "./menu-row";
import { useFloat } from "./float";
import { useOpenMenu } from "./open-menus";
import { cn } from "./utils";

export function ContextMenu({
  onOpenChange,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Root>) {
  const { actionsRef, noteOpen } = useOpenMenu();
  return (
    <ContextMenuPrimitive.Root
      actionsRef={actionsRef}
      onOpenChange={(open, details) => {
        noteOpen(open);
        onOpenChange?.(open, details);
      }}
      {...props}
    />
  );
}

export function ContextMenuTrigger({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  // `aria-haspopup` is a fact about the trigger, so it belongs here. The
  // expanded state is not: a trigger that always reports `false` tells a screen
  // reader the menu is closed while it is open, which reads worse than saying
  // nothing at all. Each call site owns `aria-expanded` and passes its own
  // menu state.
  return <ContextMenuPrimitive.Trigger aria-haspopup="menu" className={cn(className)} {...props} />;
}

export function ContextMenuContent({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Popup>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Positioner className="z-[var(--oct-z-popup)] outline-none window-no-drag">
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          className={cn(
            "window-no-drag max-h-(--available-height) min-w-[12rem] max-w-(--oct-menu-max-w) overflow-y-auto rounded-(--oct-radius-lg) bg-popover p-(--oct-menu-inset) text-popover-foreground shadow-[var(--octant-shadow-pop)] outline-none",
            className,
          )}
          {...props}
          {...useFloat(props.children)}
        />
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  );
}

export function ContextMenuGroup(props: ComponentProps<typeof ContextMenuPrimitive.Group>) {
  return <ContextMenuPrimitive.Group {...props} />;
}

export function ContextMenuLabel({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.GroupLabel>) {
  return (
    <ContextMenuPrimitive.GroupLabel
      className={cn(menuGroupLabel, "truncate", className)}
      {...props}
    />
  );
}

const contextMenuItemClassName = cn(menuRow, "window-no-drag");

export function ContextMenuItem({
  className,
  closeOnClick = true,
  destructive = false,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Item> & { readonly destructive?: boolean }) {
  return (
    <ContextMenuPrimitive.Item
      className={cn(contextMenuItemClassName, className)}
      closeOnClick={closeOnClick}
      {...(destructive ? { "data-destructive": "" } : {})}
      {...props}
    />
  );
}

export function ContextMenuCheckboxItem({
  className,
  children,
  closeOnClick = true,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.CheckboxItem>) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      className={cn(contextMenuItemClassName, className)}
      closeOnClick={closeOnClick}
      {...props}
    >
      {children}
      <ContextMenuPrimitive.CheckboxItemIndicator className="ml-auto text-foreground">
        <Check aria-hidden="true" size={16} />
      </ContextMenuPrimitive.CheckboxItemIndicator>
    </ContextMenuPrimitive.CheckboxItem>
  );
}

export function ContextMenuSub(props: ComponentProps<typeof ContextMenuPrimitive.SubmenuRoot>) {
  return <ContextMenuPrimitive.SubmenuRoot data-slot="context-menu-sub" {...props} />;
}

export function ContextMenuSubTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.SubmenuTrigger>) {
  return (
    <ContextMenuPrimitive.SubmenuTrigger
      className={cn(contextMenuItemClassName, className)}
      data-slot="context-menu-sub-trigger"
      {...props}
    >
      {children}
      <ChevronRight aria-hidden="true" className="ml-auto" size={16} />
    </ContextMenuPrimitive.SubmenuTrigger>
  );
}

export function ContextMenuSubContent({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Popup>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Positioner
        align="start"
        className="z-[var(--oct-z-popup)] outline-none window-no-drag"
        side="right"
        sideOffset={0}
      >
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          className={cn(
            "window-no-drag max-h-(--available-height) min-w-[12rem] max-w-(--oct-menu-max-w) overflow-y-auto rounded-(--oct-radius-lg) bg-popover p-(--oct-menu-inset) text-popover-foreground shadow-[var(--octant-shadow-pop)] outline-none",
            className,
          )}
          {...props}
          {...useFloat(props.children)}
        />
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  );
}

export function ContextMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return <ContextMenuPrimitive.Separator className={cn(menuSeparator, className)} {...props} />;
}
