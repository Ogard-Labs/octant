import type { ReactNode } from "react";
import type { MobileIconName } from "../ui/symbols";

export interface SwipeAction {
  readonly id: string;
  readonly label: string;
  readonly icon: MobileIconName;
  /** The palette's fill behind the action. */
  readonly fill: string;
  /** Ink drawn on top of `fill`; defaults to `colors.statusForeground`. */
  readonly ink?: string | undefined;
  readonly onPress: () => void;
}

export interface ThreadRowSwipeProps {
  readonly children: ReactNode;
  /** From the leading edge, and from the trailing one; the outermost first. */
  readonly leading: ReadonlyArray<SwipeAction>;
  readonly trailing: ReadonlyArray<SwipeAction>;
  /** In the workbench's sidebar, which has a ground of its own. */
  readonly inset?: boolean | undefined;
}

/** Where rows do not swipe, the row menu offers the same actions. */
export function ThreadRowSwipe(props: ThreadRowSwipeProps) {
  return props.children;
}
