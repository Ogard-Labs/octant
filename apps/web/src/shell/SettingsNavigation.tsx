import type { SettingsSectionId } from "@octant/contracts";
import {
  Activity,
  Bell,
  Globe,
  Puzzle,
  Brain,
  BotSparkle,
  ChevronsDownUp,
  ChartNoAxesColumnIncreasing,
  Database,
  FileText,
  FlaskConical,
  Gauge,
  Keyboard,
  Link,
  MessagesSquare,
  MousePointerClick,
  Mic,
  Monitor,
  Network,
  PanelLeft,
  Palette,
  Plug,
  HostTower,
  SlidersHorizontal,
  KeyRound,
  ShieldCheck,
  Terminal,
  Type,
  Worktree,
  type IconComponent,
} from "../ui/icons";
import { useEffect, useRef } from "react";
import type { octantSettingsNavigation } from "../settings/octantSettingsNavigation";
import { OctantButton } from "../ui/base/OctantButton";

export type { SettingsSectionId } from "@octant/contracts";

export interface SettingsNavigationItem {
  readonly id: SettingsSectionId;
  readonly label: string;
}

export interface SettingsNavigationProps {
  readonly sections: ReadonlyArray<SettingsNavigationItem>;
  readonly activeSection: SettingsSectionId;
  readonly onSelect: (sectionId: SettingsSectionId) => void;
}

/* Seven groups, each one question a person brings to Settings. General is who
   you are and what Octant tells you; Look is how it looks and is driven;
   Models is which provider and model does each job and what it costs; Threads
   is how threads start, run, compact and end, and what they open; Tools is
   what a running agent may use; Safety is what an agent may touch, reach and
   remember, and how far it runs unattended; This computer is the machine
   itself, what it stores and the other machines it talks to. */
const SETTINGS_GROUPS = [
  "General",
  "Look",
  "Models",
  "Threads",
  "Tools",
  "Safety",
  "This computer",
] as const;

interface SettingsPagePlace {
  readonly group: (typeof SETTINGS_GROUPS)[number];
  readonly icon: IconComponent;
}

/* A group lists its pages in the order they are written here, whatever order
   the registry supplies them in. Every page Settings has is placed; a page
   folded into another has no row, so it has no place either. */
const SETTINGS_PAGE_PLACES = {
  general: { group: "General", icon: SlidersHorizontal },
  notifications: { group: "General", icon: Bell },
  appearance: { group: "Look", icon: Palette },
  text: { group: "Look", icon: Type },
  sidebar: { group: "Look", icon: PanelLeft },
  keybindings: { group: "Look", icon: Keyboard },
  providers: { group: "Models", icon: Plug },
  navigator: { group: "Models", icon: BotSparkle },
  voice: { group: "Models", icon: Mic },
  usage: { group: "Models", icon: ChartNoAxesColumnIncreasing },
  code: { group: "Threads", icon: MessagesSquare },
  "chat-work": { group: "Threads", icon: FileText },
  orchestration: { group: "Threads", icon: Network },
  compaction: { group: "Threads", icon: ChevronsDownUp },
  worktrees: { group: "Threads", icon: Worktree },
  editor: { group: "Threads", icon: Terminal },
  skills: { group: "Tools", icon: Puzzle },
  integrations: { group: "Tools", icon: Link },
  browser: { group: "Tools", icon: Globe },
  "computer-use": { group: "Tools", icon: MousePointerClick },
  permissions: { group: "Safety", icon: ShieldCheck },
  limits: { group: "Safety", icon: Gauge },
  "secret-stores": { group: "Safety", icon: KeyRound },
  memory: { group: "Safety", icon: Brain },
  "remote-access": { group: "This computer", icon: Monitor },
  host: { group: "This computer", icon: HostTower },
  data: { group: "This computer", icon: Database },
  diagnostics: { group: "This computer", icon: Activity },
  experimental: { group: "This computer", icon: FlaskConical },
} satisfies Record<keyof typeof octantSettingsNavigation, SettingsPagePlace>;

const placeOf: Readonly<Partial<Record<SettingsSectionId, SettingsPagePlace>>> =
  SETTINGS_PAGE_PLACES;

const SETTINGS_PAGE_ICONS: ReadonlyMap<string, IconComponent> = new Map(
  Object.entries(SETTINGS_PAGE_PLACES).map(([id, place]) => [id, place.icon]),
);

/** The icon a Settings page carries on the rail, so the command palette shows the same one. */
export function settingsPageIcon(id: string): IconComponent | undefined {
  return SETTINGS_PAGE_ICONS.get(id);
}

const SETTINGS_PAGE_ORDER = new Map(
  Object.keys(SETTINGS_PAGE_PLACES).map((id, index) => [id, index]),
);

/**
 * Persistent Settings section navigator.
 *
 * Renders one button per available section. Selecting a button switches the
 * active section through `onSelect` (route state, not anchor scrolling) and
 * the active section is marked with `aria-current` so screen readers and
 * styling can identify it.
 */
export function SettingsNavigation({ sections, activeSection, onSelect }: SettingsNavigationProps) {
  const navigation = useRef<HTMLElement>(null);
  // A section at the end of the list (Usage, opened from the account menu)
  // otherwise opens with its highlighted row below the fold, leaving the
  // nearest visible row to read as the current page.
  useEffect(() => {
    navigation.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [activeSection]);
  if (sections.length === 0) return null;
  // A search filters the rail but never reorders it: the rail stays the map
  // a person knows, and the results lead with the page the query names.
  return (
    <nav aria-label="Settings sections" className="settings-navigation" ref={navigation}>
      {SETTINGS_GROUPS.map((group) => {
        const groupedSections = sections
          .filter((section) => placeOf[section.id]?.group === group)
          .toSorted(
            (left, right) =>
              (SETTINGS_PAGE_ORDER.get(left.id) ?? 0) - (SETTINGS_PAGE_ORDER.get(right.id) ?? 0),
          );
        if (groupedSections.length === 0) return null;
        return (
          <div className="settings-navigation__group" key={group}>
            <p className="oct-nav-group setnav-section">{group}</p>
            <ul>
              {groupedSections.map((section) => {
                const isActive = section.id === activeSection;
                const Icon = placeOf[section.id]?.icon;
                if (Icon === undefined) return null;
                return (
                  <li key={section.id}>
                    <OctantButton
                      aria-current={isActive ? "page" : undefined}
                      className="oct-nav-name setnav-item window-no-drag justify-start rounded-lg"
                      onClick={() => onSelect(section.id)}
                      type="button"
                      variant="bare"
                    >
                      <Icon aria-hidden="true" className="icon" size={16} />
                      <span>{section.label}</span>
                    </OctantButton>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
