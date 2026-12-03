import type { ComponentProps } from "react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "../shadcn/tabs";
import { cn } from "../shadcn/utils";

export function OctantTabs(props: ComponentProps<typeof Tabs>) {
  return <Tabs {...props} />;
}

/**
 * Each tab keeps its own box from dragging the window, not the list: a list is
 * as wide as its strip, and in a pane's header the run after its last tab was
 * a stretch of the window's top row that moved nothing.
 */
export function OctantTabsList({ className, ...props }: ComponentProps<typeof TabsList>) {
  return <TabsList className={cn(className)} {...props} />;
}

export function OctantTabsTab({ className, ...props }: ComponentProps<typeof TabsTab>) {
  return <TabsTab className={cn("window-no-drag", className)} {...props} />;
}

export function OctantTabsPanel({ className, ...props }: ComponentProps<typeof TabsPanel>) {
  return <TabsPanel className={cn(className)} {...props} />;
}
