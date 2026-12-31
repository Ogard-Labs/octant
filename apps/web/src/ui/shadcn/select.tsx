import { Select as SelectPrimitive } from "@base-ui/react/select";
import { Check, ChevronDown } from "../icons";
import type { ComponentProps } from "react";
import { fieldPaint } from "./field-paint";
import { menuGroupLabel, menuRow } from "./menu-row";
import { useFloat } from "./float";
import { cn } from "./utils";

export function Select(props: ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

export function SelectTrigger({
  className,
  children,
  variant = "default",
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger> & {
  readonly variant?: "default" | "bare";
}) {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        "octant-control-line",
        variant === "bare"
          ? "inline-flex min-h-[round(1.714rem,2px)] items-center gap-1 rounded-md bg-transparent px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:bg-(--oct-fill-4) focus-visible:text-foreground whitespace-nowrap outline-none disabled:pointer-events-none disabled:cursor-default disabled:opacity-(--oct-disabled-opacity) [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([width]):not([class*='size-'])]:size-(--oct-icon-xs)"
          : [
              fieldPaint,
              "flex h-(--octant-field-h,round(2rem,2px)) w-full items-center justify-between gap-2 px-2 py-1 text-[length:var(--oct-text-detail)] text-foreground whitespace-nowrap outline-none disabled:pointer-events-none disabled:cursor-default disabled:opacity-(--oct-disabled-opacity) aria-invalid:border-destructive aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([width]):not([class*='size-'])]:size-(--oct-icon-md) [&_svg:not([class*='text-'])]:text-muted-foreground",
            ],
        className,
      )}
      data-slot="select-trigger"
      {...props}
    >
      {children ?? <SelectPrimitive.Value />}
      <SelectPrimitive.Icon className="shrink-0 text-muted-foreground">
        <ChevronDown aria-hidden="true" data-icon="inline-end" size={12} />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectPopup({ className, ...props }: ComponentProps<typeof SelectPrimitive.Popup>) {
  return (
    <SelectPrimitive.Popup
      className={cn(
        "z-[var(--oct-z-popup)] max-h-[min(18rem,var(--available-height,18rem))] max-w-[min(max(var(--anchor-width),var(--oct-menu-max-w)),var(--available-width,100vw))] min-w-[var(--anchor-width)] overflow-auto rounded-(--oct-radius-lg) bg-popover p-(--oct-menu-inset) text-popover-foreground shadow-[var(--octant-shadow-pop)] outline-none",
        className,
      )}
      data-slot="select-content"
      {...props}
      {...useFloat(props.children)}
    />
  );
}

export function SelectGroup(props: ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

export function SelectGroupLabel({
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.GroupLabel>) {
  return (
    <SelectPrimitive.GroupLabel
      className={cn(menuGroupLabel, className)}
      data-slot="select-group-label"
      {...props}
    />
  );
}

export function SelectItem({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      // The trailing padding is the check mark's column: its inset, its 16px and the row gap.
      className={cn(menuRow, "w-full pr-(--oct-menu-row-trail)", className)}
      data-slot="select-item"
      {...props}
    >
      {/* The text takes the row's room and no more, so a long second line
          or a long word wraps inside the popup instead of widening it. */}
      <SelectPrimitive.ItemText className="min-w-0 flex-1 break-words">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-(--oct-menu-row-inset) flex size-(--oct-icon-md) items-center justify-center">
        <Check aria-hidden="true" size={16} />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export function SelectPortal(props: ComponentProps<typeof SelectPrimitive.Portal>) {
  return <SelectPrimitive.Portal {...props} />;
}

export function SelectPositioner(props: ComponentProps<typeof SelectPrimitive.Positioner>) {
  return <SelectPrimitive.Positioner {...props} />;
}

export function SelectValue(props: ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value {...props} />;
}
