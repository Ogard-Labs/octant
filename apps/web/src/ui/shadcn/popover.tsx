import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { ComponentProps } from "react";
import { useFloat } from "./float";
import { cn } from "./utils";

/*
 * The popup is a floating overlay, so it keeps a shadow — shadows are reserved
 * for things that genuinely float. `--octant-shadow-pop` is only the drop; the
 * float recipe in components.css (keyed on `data-slot`) draws the one hairline
 * outline, so the popup sets no border or ring of its own.
 *
 * How it arrives and leaves is not written here: every overlay shares the
 * motion in components.css ("Overlay motion"), keyed on `data-slot`.
 */

export function Popover(props: ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

export function PopoverTrigger({
  className,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return (
    <PopoverPrimitive.Trigger
      className={cn(
        "inline-flex cursor-default items-center justify-center rounded-lg outline-none",
        className,
      )}
      data-slot="popover-trigger"
      {...props}
    />
  );
}

export function PopoverPortal(props: ComponentProps<typeof PopoverPrimitive.Portal>) {
  return <PopoverPrimitive.Portal {...props} />;
}

export function PopoverPositioner(props: ComponentProps<typeof PopoverPrimitive.Positioner>) {
  return <PopoverPrimitive.Positioner {...props} />;
}

export function PopoverPopup({
  className,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Popup>) {
  return (
    <PopoverPrimitive.Popup
      className={cn(
        "z-[var(--oct-z-popup)] rounded-(--oct-radius-lg) bg-popover p-2 text-sm text-popover-foreground shadow-[var(--octant-shadow-pop)] outline-none",
        className,
      )}
      data-slot="popover-content"
      {...props}
      {...useFloat(props.children)}
    />
  );
}

export function PopoverTitle({
  className,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Title>) {
  return (
    <PopoverPrimitive.Title
      className={cn("text-sm font-semibold text-foreground", className)}
      data-slot="popover-title"
      {...props}
    />
  );
}

export function PopoverDescription({
  className,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Description>) {
  return (
    <PopoverPrimitive.Description
      className={cn("text-sm text-muted-foreground", className)}
      data-slot="popover-description"
      {...props}
    />
  );
}
