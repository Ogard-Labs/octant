import type { OctantMode } from "@octant/contracts/modes";
import {
  Archive,
  BellRing,
  BotSparkle,
  ListChecks,
  Clock,
  Folders,
  House,
  Palette,
  PanelLeft,
  Pin,
  Play,
  Plug,
  Puzzle,
  Search,
  Settings,
  SquareCheck,
  SquarePen,
  Undo2,
  type IconComponent,
} from "../ui/icons";
import { dockToolIcon } from "../shell/dockToolIcons";
import { modeIcons } from "../shell/ModeSwitcher";
import { RIGHT_UTILITY_DOCK_SURFACES } from "../shell/rightUtilityDockModel";
import { settingsPageIcon } from "../shell/SettingsNavigation";
import { navigationIcon } from "../shell/SidebarNavigation";
import type { SidebarNavigationDescriptorId } from "../shell/navigationModel";
import type { OctantCommand } from "./commandModel";

const MODES: ReadonlyArray<OctantMode> = ["chat", "work", "code"];

function modeIcon(mode: string | undefined): IconComponent | undefined {
  const known = MODES.find((candidate) => candidate === mode);
  return known === undefined ? undefined : modeIcons[known];
}

function dockIcon(id: string): IconComponent | undefined {
  const surface = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === id);
  return surface === undefined ? undefined : dockToolIcon(surface.id);
}

function destinationIcon(id: string): IconComponent | undefined {
  if (id === "home") return House;
  // Design Studio is not on the rail; it takes the palette that names design
  // elsewhere, so no row in Go to stands without a glyph.
  if (id === "design-studio") return Palette;
  // The other destinations use the rail's own ids.
  return navigationIcon(id as SidebarNavigationDescriptorId);
}

function frontThreadIcon(action: string): IconComponent | undefined {
  if (action === "pin") return Pin;
  if (action === "settle") return ListChecks;
  if (action === "reopen") return Undo2;
  if (action === "wake") return BellRing;
  if (action === "archive") return Archive;
  if (action.startsWith("snooze")) return Clock;
  return undefined;
}

/**
 * The glyph a palette row leads with: the one the rail, the Settings rail, the
 * dock or the mode switcher already draws for the same place or tool, so a
 * command reads as the control it stands for. A command with no such glyph
 * keeps the column empty, and its words stay on the others' edge.
 */
export function commandIcon(command: OctantCommand): IconComponent | undefined {
  const [kind = "", first = "", second = ""] = command.id.split(":");
  switch (kind) {
    case "mode":
      return modeIcon(first);
    case "destination":
      return destinationIcon(first);
    case "settings-page":
      return settingsPageIcon(first);
    case "settings":
      return Settings;
    case "dock-tool":
      return dockIcon(first);
    case "skill":
      return Puzzle;
    case "plugin":
      return command.group === "Connectors" ? Plug : Puzzle;
    case "project-action":
      return Play;
    case "project":
      return Folders;
    case "needs-you":
      return BellRing;
    case "workspace":
      if (first === "toggle-sidebar") return PanelLeft;
      if (first === "todos" || first === "new-todo") return SquareCheck;
      if (first === "navigator") return BotSparkle;
      return undefined;
    case "thread":
      if (first === "new") return SquarePen;
      if (first === "search") return Search;
      if (first === "next-waiting") return BellRing;
      // Review lists finished threads to settle, so it takes Settle's glyph.
      if (first === "review") return ListChecks;
      if (first === "front") return frontThreadIcon(second);
      return modeIcon(first);
    default:
      return undefined;
  }
}
