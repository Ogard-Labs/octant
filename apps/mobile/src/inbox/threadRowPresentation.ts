import type { MobileInboxRow } from "@octant/client-runtime";
import type { ThemeColors } from "../../design-system";
import type { MobileIconName } from "../ui/IconButton";
import type { ThreadRowKind } from "./threadRowState";

export function threadModeLabel(mode: MobileInboxRow["mode"]): string {
  return mode === "code" ? "Code" : mode === "work" ? "Work" : "Chat";
}

export function threadModeIcon(mode: MobileInboxRow["mode"]): MobileIconName {
  if (mode === "work") return "briefcase-outline";
  return mode === "code" ? "code-slash" : "chatbubble-outline";
}

/** The ink a row's state is drawn in. */
export function threadRowInk(kind: ThreadRowKind, colors: ThemeColors): string {
  switch (kind) {
    case "input":
    case "waiting":
      return colors.warning;
    case "failed":
      return colors.danger;
    case "finished":
      return colors.success;
    case "review":
      return colors.palettePurple;
    case "working":
      return colors.paletteBlue;
    case "idle":
    case "settled":
      return colors.textTertiary;
  }
}

/**
 * Only a settled row steps back. A working row once faded too, and on Home the
 * one thread that was running read as disabled.
 */
export function rowStepsBack(kind: ThreadRowKind): boolean {
  return kind === "settled";
}

/**
 * Whether rows carry their provider's mark: only when the person's computers
 * offer more than one provider, since a mark every row shares tells nothing
 * apart. Two accounts of one provider draw the same mark.
 */
export function rowNamesProvider(driverKinds: Iterable<string>): boolean {
  return new Set(driverKinds).size > 1;
}
