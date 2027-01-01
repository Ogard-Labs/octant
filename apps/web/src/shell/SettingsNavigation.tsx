import type { SettingsSectionId } from "@octant/contracts";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { SETTINGS_PAGE_GROUPS, settingsPageOf } from "../settings/settingsPages";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTabs, OctantTabsList, OctantTabsTab } from "../ui/base/OctantTabs";

export type { SettingsSectionId } from "@octant/contracts";

export interface SettingsNavigationItem {
  readonly id: SettingsSectionId;
  readonly label: string;
}

export interface SettingsNavigationProps {
  /** The sections this window can show; a page is listed while one of its parts is among them. */
  readonly sections: ReadonlyArray<SettingsNavigationItem>;
  readonly activeSection: SettingsSectionId;
  readonly onSelect: (sectionId: SettingsSectionId) => void;
}

/**
 * Persistent Settings page navigator.
 *
 * Renders one button per page and marks the open one with `aria-current`.
 * Selecting a page opens its first part (route state, not anchor scrolling);
 * the parts are tabs on the page itself.
 *
 * The list is one Tab stop: Up, Down, Home and End move between its rows, so
 * the page after it is one press of Tab away and not fifteen.
 */
export function SettingsNavigation({ sections, activeSection, onSelect }: SettingsNavigationProps) {
  const navigation = useRef<HTMLElement>(null);
  const [reached, setReached] = useState<string>();
  // A page at the end of the list (Usage, opened from the account menu)
  // otherwise opens with its highlighted row below the fold, leaving the
  // nearest visible row to read as the current page.
  useEffect(() => {
    navigation.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [activeSection]);
  // A search filters the list but never reorders it: the list stays the map
  // a person knows, and the results lead with the page the query names. A page
  // left with one matching part opens on that part.
  const shown = new Set<string>(sections.map(({ id }) => id));
  const groups = SETTINGS_PAGE_GROUPS.map(({ label, pages }) => ({
    label,
    rows: pages.flatMap((page) => {
      const first = page.parts.find((part) => shown.has(part));
      return first === undefined ? [] : [{ page, first }];
    }),
  })).filter(({ rows }) => rows.length > 0);
  if (groups.length === 0) return null;
  const listed = groups.flatMap(({ rows }) => rows.map(({ page }) => page.label));
  const activePage = settingsPageOf(activeSection)?.label;
  const tabStop =
    [reached, activePage].find((label) => label !== undefined && listed.includes(label)) ??
    listed[0];
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(".setnav-item")];
    const at = rows.findIndex((row) => row === document.activeElement);
    const next = {
      ArrowDown: Math.min(at + 1, rows.length - 1),
      ArrowUp: Math.max(at - 1, 0),
      Home: 0,
      End: rows.length - 1,
    }[event.key];
    if (at < 0 || next === undefined) return;
    event.preventDefault();
    rows[next]?.focus();
  };
  return (
    <nav
      aria-label="Settings sections"
      className="settings-navigation"
      onBlur={(event) => {
        // Tab comes back to the page that is open, not to the last row passed.
        if (!event.currentTarget.contains(event.relatedTarget)) setReached(undefined);
      }}
      onKeyDown={onKeyDown}
      ref={navigation}
    >
      {groups.map(({ label, rows }) => (
        <ul aria-label={label} className="settings-navigation__group" key={label}>
          {rows.map(({ page, first }) => (
            <li key={page.label}>
              <OctantButton
                aria-current={page.label === activePage ? "page" : undefined}
                className="oct-nav-name setnav-item justify-start rounded-lg"
                onClick={() => onSelect(first)}
                onFocus={() => setReached(page.label)}
                tabIndex={page.label === tabStop ? 0 : -1}
                type="button"
                variant="bare"
              >
                <page.icon aria-hidden="true" className="icon" size={16} />
                <span>{page.label}</span>
              </OctantButton>
            </li>
          ))}
        </ul>
      ))}
    </nav>
  );
}

type SettingsSections = SettingsNavigationProps["sections"];

function partsOf(sections: SettingsSections, activeSection: SettingsSectionId) {
  const page = settingsPageOf(activeSection);
  const parts =
    page?.parts.flatMap((part) => sections.find((section) => section.id === part) ?? []) ?? [];
  return page === undefined || parts.length < 2 ? undefined : { page, parts };
}

/** Whether the open page's tabs start with the page's own name: "Appearance". */
export function settingsPartsNamePage(
  sections: SettingsSections,
  activeSection: SettingsSectionId,
): boolean {
  const open = partsOf(sections, activeSection);
  return open !== undefined && open.parts[0]?.label === open.page.label;
}

/** The parts of the open page, as tabs beside its title. A page of one part has none. */
export function SettingsPageParts({ sections, activeSection, onSelect }: SettingsNavigationProps) {
  const open = partsOf(sections, activeSection);
  if (open === undefined) return null;
  const { page, parts } = open;
  return (
    <OctantTabs
      onValueChange={(value) => {
        const part = parts.find(({ id }) => id === value);
        if (part !== undefined) onSelect(part.id);
      }}
      value={activeSection}
    >
      <OctantTabsList aria-label={`Parts of ${page.label}`} className="settings-view__parts">
        {parts.map((part) => (
          <OctantTabsTab key={part.id} value={part.id}>
            {part.label}
          </OctantTabsTab>
        ))}
      </OctantTabsList>
    </OctantTabs>
  );
}
