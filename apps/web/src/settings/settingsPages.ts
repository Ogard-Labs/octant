import type { SettingsSectionId } from "@octant/contracts";
import {
  AppWindow,
  Bell,
  Box,
  ChartNoAxesColumn,
  Cloud,
  Cpu,
  Devices,
  Keyboard,
  MessagesSquare,
  Monitor,
  Network,
  NotebookPen,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  Worktree,
  type IconComponent,
} from "../ui/icons";
import { octantSettingsNavigation } from "./octantSettingsNavigation";

type PartId = keyof typeof octantSettingsNavigation;

/** One row in Settings' list, read in one part or in several with rows under it. */
export interface SettingsPage {
  readonly label: string;
  readonly icon: IconComponent;
  /** Each part is a section of the registry, with its own name, id and links. */
  readonly parts: readonly [PartId, ...ReadonlyArray<PartId>];
}

/**
 * Settings' list, in its order. A group is one question a person brings here:
 * how Octant is for them, how threads and their agents work, what an agent may
 * use, and the computer itself with what it is connected to and what it cost.
 * A page of several parts takes a name of its own, and its parts keep theirs,
 * since those are the names the app and its links say.
 */
export const SETTINGS_PAGE_GROUPS: ReadonlyArray<{
  readonly label: string;
  readonly pages: ReadonlyArray<SettingsPage>;
}> = [
  {
    label: "Octant",
    pages: [
      { label: "General", icon: SlidersHorizontal, parts: ["general", "experimental"] },
      { label: "Appearance", icon: Palette, parts: ["appearance", "text", "sidebar"] },
      { label: "Notifications", icon: Bell, parts: ["notifications"] },
      { label: "Keybindings", icon: Keyboard, parts: ["keybindings"] },
    ],
  },
  {
    label: "Threads",
    pages: [
      { label: "Models", icon: Cpu, parts: ["providers", "harness", "navigator", "voice"] },
      { label: "Threads", icon: MessagesSquare, parts: ["threads", "instructions", "compaction"] },
      { label: "Agents & limits", icon: Network, parts: ["orchestration", "limits"] },
      { label: "Code & worktrees", icon: Worktree, parts: ["worktrees", "editor"] },
    ],
  },
  {
    label: "Tools",
    pages: [
      {
        label: "Skills & connectors",
        icon: Box,
        parts: ["connectors", "mcp-servers", "skills", "integrations", "claude-codex"],
      },
      { label: "Browser & apps", icon: AppWindow, parts: ["browser", "computer-use"] },
      { label: "Permissions", icon: ShieldCheck, parts: ["permissions", "secret-stores"] },
      { label: "Memory", icon: NotebookPen, parts: ["memory"] },
    ],
  },
  {
    label: "Computers",
    pages: [
      { label: "Computers & devices", icon: Devices, parts: ["remote-access"] },
      { label: "Storage", icon: Cloud, parts: ["storage"] },
      { label: "This computer", icon: Monitor, parts: ["host", "data", "diagnostics"] },
      { label: "Usage", icon: ChartNoAxesColumn, parts: ["usage"] },
    ],
  },
];

const PAGE_OF: ReadonlyMap<string, SettingsPage> = new Map(
  SETTINGS_PAGE_GROUPS.flatMap(({ pages }) =>
    pages.flatMap((page) => page.parts.map((part) => [part, page] as const)),
  ),
);

/** The page a section is read on. */
export function settingsPageOf(section: SettingsSectionId | string): SettingsPage | undefined {
  return PAGE_OF.get(section);
}

/** Where a section is found: "Threads › Compaction", or its page where the two share a name. */
export function settingsPath(section: SettingsSectionId): string | undefined {
  const page = PAGE_OF.get(section);
  if (page === undefined) return undefined;
  const part = octantSettingsNavigation[section as PartId].label;
  return part === page.label ? part : `${page.label} › ${part}`;
}
