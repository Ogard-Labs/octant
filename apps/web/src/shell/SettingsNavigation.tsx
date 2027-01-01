import type { SettingsSectionId } from "@octant/contracts";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { SettingsOwnPart } from "../settings/SettingsPageTabs";
import { SETTINGS_PAGE_GROUPS, settingsPageOf, type SettingsPage } from "../settings/settingsPages";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTabs, OctantTabsList, OctantTabsTab } from "../ui/base/OctantTabs";

export type { SettingsSectionId } from "@octant/contracts";

export interface SettingsNavigationItem {
  readonly id: SettingsSectionId;
  readonly label: string;
  /** The parts the section keeps itself, once it has said which it has. */
  readonly own?: ReadonlyArray<SettingsOwnPart> | undefined;
}

interface SettingsPartsProps {
  /** The sections this window can show; a page is listed while one of its parts is among them. */
  readonly sections: ReadonlyArray<SettingsNavigationItem>;
  readonly activeSection: SettingsSectionId;
  /** The open one of the section's own parts, the first while none is named. */
  readonly activePart?: string | undefined;
  /** Opens a section, at one of its own parts where the row or the tab names one. */
  readonly onSelect: (sectionId: SettingsSectionId, part?: string) => void;
}

export interface SettingsNavigationProps extends SettingsPartsProps {
  /** Lists the pages alone: under a search, and where the page has its parts as tabs. */
  readonly pagesOnly?: boolean;
}

/** A part of a page as Settings names it: a section, or a part a section keeps itself. */
interface SettingsPart {
  readonly section: SettingsSectionId;
  readonly own?: string;
  readonly label: string;
}

function partsOf(
  page: SettingsPage,
  sections: SettingsPartsProps["sections"],
): ReadonlyArray<SettingsPart> {
  return page.parts.flatMap((id): ReadonlyArray<SettingsPart> => {
    const section = sections.find((each) => each.id === id);
    if (section === undefined) return [];
    return section.own === undefined
      ? [{ section: section.id, label: section.label }]
      : section.own.map((part) => ({ section: section.id, own: part.id, label: part.label }));
  });
}

/** The open page with its parts, and the part that is open. */
function openPageOf({ sections, activeSection, activePart }: Omit<SettingsPartsProps, "onSelect">) {
  const page = settingsPageOf(activeSection);
  if (page === undefined) return undefined;
  const parts = partsOf(page, sections);
  const here = parts.filter(({ section }) => section === activeSection);
  return { page, parts, part: here.find(({ own }) => own === activePart) ?? here[0] };
}

/**
 * The parts with a row of their own under the page's. A first part that has the
 * page's name is the page's own row, and one part alone is the page itself.
 */
function partsUnder(page: SettingsPage, parts: ReadonlyArray<SettingsPart>) {
  return parts.length < 2 ? [] : parts.filter(({ label }) => label !== page.label);
}

/**
 * Settings' list of pages, each row a page and the open page's parts under it.
 * The open row is marked with `aria-current`. A page's own row opens its first
 * part.
 *
 * A page that was opened keeps its parts in view for as long as the list stands,
 * so opening another never moves its row from under the pointer, and no row goes
 * away with the keyboard on it.
 *
 * The list is one Tab stop: Up, Down, Home and End move between its rows, so
 * the page after it is one press of Tab away and not fifteen.
 */
export function SettingsNavigation(props: SettingsNavigationProps) {
  const { sections, onSelect, pagesOnly = false } = props;
  const [reached, setReached] = useState<string>();
  const [opened, setOpened] = useState<ReadonlyArray<SettingsPage>>([]);
  const open = openPageOf(props);
  if (open !== undefined && !opened.includes(open.page)) setOpened([...opened, open.page]);
  // A search filters the list but never reorders it: the list stays the map
  // a person knows, and the results lead with the page the query names. A page
  // left with one matching part opens on that part.
  const groups = SETTINGS_PAGE_GROUPS.map(({ label, pages }) => ({
    label,
    rows: pages.flatMap((page) => {
      const parts = partsOf(page, sections);
      const [first] = parts;
      if (first === undefined) return [];
      return [{ page, first, under: opened.includes(page) ? partsUnder(page, parts) : [] }];
    }),
  })).filter(({ rows }) => rows.length > 0);
  if (groups.length === 0) return null;
  const openLabel = pagesOnly ? open?.page.label : openRowLabel(open);
  const listed = groups.flatMap(({ rows }) =>
    rows.flatMap(({ page, under }) => [
      page.label,
      ...(pagesOnly ? [] : under.map(({ label }) => label)),
    ]),
  );
  // No two rows have the same name, so the name is the row.
  const tabStop =
    [reached, openLabel].find((label) => label !== undefined && listed.includes(label)) ??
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
  const row = (label: string, part: SettingsPart, icon?: ReactNode, holdsOpen = false) => (
    <OctantButton
      aria-current={label === openLabel ? "page" : undefined}
      className="oct-nav-name setnav-item justify-start rounded-lg"
      data-holds-open={holdsOpen ? "true" : undefined}
      onClick={() => onSelect(part.section, part.own)}
      onFocus={() => setReached(label)}
      tabIndex={label === tabStop ? 0 : -1}
      type="button"
      variant="bare"
    >
      {icon}
      <span>{label}</span>
    </OctantButton>
  );
  return (
    <nav
      aria-label="Settings sections"
      className="settings-navigation"
      onBlur={(event) => {
        // Tab comes back to the row that is open, not to the last one passed.
        if (!event.currentTarget.contains(event.relatedTarget)) setReached(undefined);
      }}
      onKeyDown={onKeyDown}
    >
      {groups.map(({ label, rows }) => (
        <ul aria-label={label} className="settings-navigation__group" key={label}>
          {rows.map(({ page, first, under }) => (
            <li className="settings-navigation__page" key={page.label}>
              {row(
                page.label,
                first,
                <page.icon aria-hidden="true" className="icon" size={16} />,
                page === open?.page && page.label !== openLabel,
              )}
              {pagesOnly || under.length === 0 ? null : (
                <ul aria-label={page.label} className="settings-navigation__parts">
                  {under.map((part) => (
                    <li key={part.label}>{row(part.label, part)}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      ))}
    </nav>
  );
}

/** The name on the open row, and over the page beside it. */
function openRowLabel(open: ReturnType<typeof openPageOf>): string | undefined {
  return open === undefined || open.parts.length < 2 ? open?.page.label : open.part?.label;
}

/** What the page in front is called: its open part's name, or the page's where its parts are tabs. */
export function settingsOpenName(
  props: Omit<SettingsNavigationProps, "onSelect">,
): string | undefined {
  const open = openPageOf(props);
  return props.pagesOnly === true ? open?.page.label : openRowLabel(open);
}

/** Whether the open page's tabs start with the page's own name: "Appearance". */
export function settingsPartsNamePage(props: Omit<SettingsPartsProps, "onSelect">): boolean {
  const open = openPageOf(props);
  return open !== undefined && open.parts.length > 1 && open.parts[0]?.label === open.page.label;
}

/** The parts of the open page as tabs beside its title, where no list stands beside it. */
export function SettingsPageParts(props: SettingsPartsProps) {
  const open = openPageOf(props);
  if (open === undefined || open.parts.length < 2) return null;
  const idOf = (part: SettingsPart) => part.own ?? part.section;
  return (
    <OctantTabs
      onValueChange={(value) => {
        const part = open.parts.find((each) => idOf(each) === value);
        if (part !== undefined) props.onSelect(part.section, part.own);
      }}
      value={open.part === undefined ? null : idOf(open.part)}
    >
      <OctantTabsList aria-label={`Parts of ${open.page.label}`} className="settings-view__parts">
        {open.parts.map((part) => (
          <OctantTabsTab key={idOf(part)} value={idOf(part)}>
            {part.label}
          </OctantTabsTab>
        ))}
      </OctantTabsList>
    </OctantTabs>
  );
}
