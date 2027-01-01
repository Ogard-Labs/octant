import { Toggle } from "@base-ui/react/toggle";
import {
  ToggleGroup as ToggleGroupPrimitive,
  type ToggleGroupProps,
} from "@base-ui/react/toggle-group";
import type { ComponentProps } from "react";
import { cn } from "./utils";

export function ToggleGroup<Value extends string>({
  className,
  ...props
}: ToggleGroupProps<Value>) {
  return (
    <ToggleGroupPrimitive<Value>
      className={cn("inline-flex w-fit items-center rounded-lg bg-(--oct-tray) p-[2px]", className)}
      data-slot="toggle-group"
      {...props}
    />
  );
}

export function ToggleGroupItem<Value extends string>({
  className,
  ...props
}: ComponentProps<typeof Toggle<Value>>) {
  return (
    <Toggle<Value>
      className={cn(
        "octant-control-line inline-flex h-[calc(var(--octant-field-h,round(2rem,2px))-4px)] cursor-default items-center justify-center gap-1 rounded-sm border border-transparent px-(--octant-choice-inset,8px) text-sm font-medium whitespace-nowrap text-(--octant-text-secondary) outline-none hover:text-foreground data-pressed:bg-(--oct-tray-thumb) data-pressed:shadow-(--oct-tray-thumb-shadow) data-pressed:text-foreground disabled:pointer-events-none disabled:cursor-default disabled:opacity-(--oct-disabled-opacity)",
        className,
      )}
      data-slot="toggle-group-item"
      {...props}
    />
  );
}
