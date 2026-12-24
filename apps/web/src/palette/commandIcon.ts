import {
  Archive,
  BellRing,
  BotSparkle,
  ListChecks,
  Clock,
  Folders,
  House,
  MessageSquare,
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
import { RIGHT_UTILITY_DOCK_SURFACES } from "../shell/rightUtilityDockModel";
import { settingsPageIcon } from "../shell/SettingsNavigation";
import { navigationIcon } from "../shell/SidebarNavigation";
import type { SidebarNavigationDescriptorId } from "../shell/navigationModel";
import type { OctantCommand } from "./commandModel";

function dockIcon(id: string): IconComponent | undefined {
  const surface = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === id);
  return surface === undefined ? undefined : dockToolIcon(surface.id);
}

function destinationIcon(id: string): IconComponent | undefined {
  if (id === "home") return House;
  // Design Studio is not on the rail; it takes the palette that names design
  // elsewhere, so no row in Go to stands without a glyph.
  if (id === "design-studio") return Palette;
  if (id === "archive") return Archive;
  if (id === "decisions") return dockIcon(id);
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
 * Use the same glyph as the rail, Settings or the dock for a place or tool.
 * A command with no such glyph keeps the column empty so its words align.
 */
export function commandIcon(command: OctantCommand): IconComponent | undefined {
  const [kind = "", first = "", second = ""] = command.id.split(":");
  switch (kind) {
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
    case "needs-you":
      return BellRing;
    case "workspace":
      if (first === "toggle-sidebar") return PanelLeft;
      if (first === "new-todo") return SquareCheck;
      if (first === "navigator") return BotSparkle;
      return undefined;
    case "project":
      // A Project's own row stands behind its mark; these add one.
      return Folders;
    case "thread":
      if (first === "new") return SquarePen;
      if (first === "search") return Search;
      if (first === "next-waiting") return BellRing;
      // Review lists finished threads to settle, so it takes Settle's glyph.
      if (first === "review") return ListChecks;
      if (first === "front") return frontThreadIcon(second);
      if (first === "chat" || first === "work" || first === "code") return MessageSquare;
      return undefined;
    default:
      return undefined;
  }
}
