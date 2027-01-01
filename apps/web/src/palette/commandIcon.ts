import { isThreadRoute } from "@octant/contracts/thread-route";
import { NavigatorAvatar } from "../bots/BotAvatar";
import {
  Archive,
  BellRing,
  CircleCheck,
  Clock,
  Devices,
  FileSearch,
  FileSpreadsheet,
  FileText,
  Folders,
  Gauge,
  House,
  MessageSquare,
  NotebookPen,
  Palette,
  PanelLeft,
  Pin,
  Play,
  Plug,
  Box,
  LayoutTemplate,
  ListCollapse,
  Search,
  Settings,
  Sparkles,
  SquareCheck,
  SquarePen,
  Terminal,
  Undo2,
  Wrench,
  type IconComponent,
} from "../ui/icons";
import { dockToolIcon } from "../shell/dockToolIcons";
import { RIGHT_UTILITY_DOCK_SURFACES } from "../shell/rightUtilityDockModel";
import { settingsPageOf } from "../settings/settingsPages";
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
  // Notebook's three views.
  if (id === "to-dos") return SquareCheck;
  if (id === "notes") return NotebookPen;
  if (id === "prompts") return MessageSquare;
  if (id === "decisions") return dockIcon(id);
  // The other destinations use the rail's own ids.
  return navigationIcon(id as SidebarNavigationDescriptorId);
}

function frontThreadIcon(action: string): IconComponent | undefined {
  if (action === "pin") return Pin;
  if (action === "settle") return CircleCheck;
  if (action === "reopen") return Undo2;
  if (action === "wake") return BellRing;
  if (action === "archive") return Archive;
  if (action === "move-computer") return Devices;
  // Whether it settles by itself is the same subject as Settle.
  if (action.startsWith("auto-settle")) return CircleCheck;
  if (action.startsWith("snooze")) return Clock;
  return undefined;
}

/** What each of Octant's own commands makes. */
const ARTIFACT_COMMAND_ICONS: Readonly<Partial<Record<string, IconComponent>>> = {
  doc: FileText,
  sheet: FileSpreadsheet,
  deck: LayoutTemplate,
  design: Palette,
};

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
      return settingsPageOf(first)?.icon;
    case "settings":
      return Settings;
    case "dock-tool":
      return dockIcon(first);
    case "skill":
      return Box;
    case "provider-skill":
      return Sparkles;
    case "plugin":
      return command.group === "Connectors" ? Plug : Box;
    case "project-action":
      return Play;
    case "needs-you":
      return BellRing;
    case "artifact-command":
      return ARTIFACT_COMMAND_ICONS[first];
    case "saved-prompt":
      return MessageSquare;
    case "provider-command":
      return Terminal;
    case "babysit-pr":
      return Wrench;
    case "code":
      return FileSearch;
    case "workspace":
      if (first === "toggle-sidebar") return PanelLeft;
      if (first === "new-todo") return SquareCheck;
      if (first === "new-note") return NotebookPen;
      if (first === "new-prompt") return MessageSquare;
      if (first === "navigator") return NavigatorAvatar;
      if (first === "context-usage") return Gauge;
      return undefined;
    case "project":
      // A Project's own row stands behind its mark; these add one.
      return Folders;
    case "thread":
      if (first === "new") return SquarePen;
      if (first === "search" || first === "search-messages") return Search;
      if (first === "next-waiting") return BellRing;
      // Review lists finished threads to settle, so it takes Settle's glyph.
      if (first === "review") return CircleCheck;
      if (first === "front") return frontThreadIcon(second);
      if (first === "reply-detail" || first === "reply-detail-cycle") return ListCollapse;
      if (isThreadRoute(first)) return MessageSquare;
      return undefined;
    default:
      return undefined;
  }
}
