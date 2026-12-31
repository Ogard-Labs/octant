import "../styles/work-list.css";
import type { PullRequestStateKind } from "../checkout/pullRequestState";
import type { IconComponent } from "../ui/icons";
import { memo, type ReactNode } from "react";
import { ArrowUpDown, ChevronDown } from "../ui/icons";
import { compactRelativeTimeLabel } from "../lib/relativeTime";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import {
  OctantMenuCheckboxItem,
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { OctantStatusDot } from "../ui/base/OctantStatusDot";
import { OctantTooltip } from "../ui/base/OctantTooltip";

/**
 * The list the pull-request and issue places share: two-line rows, a slim group
 * head and the header's icon menus. Both lists draw the same row so a person
 * learns one list.
 */

export interface WorkListState {
  readonly label: string;
  readonly tone: PullRequestStateKind;
  readonly forgeState?: "completed" | "not-planned";
  readonly Icon: IconComponent;
}

export interface WorkListRowProps {
  readonly title: string;
  readonly state: WorkListState;
  /** Named on the meta line; leave it out where the list is of one repository. */
  readonly repository?: string;
  readonly author: string;
  /** Absent where the tracker reports when an item was opened, or no date at all. */
  readonly updatedAt?: string;
  /** Shown as the age, and named Opened on hover, when there is no `updatedAt`. */
  readonly openedAt?: string;
  /** Absent where the tracker names an item by its own identifier, which `reference` carries. */
  readonly number?: number;
  /**
   * How the number is written where `#12` would misname it: a GitLab merge
   * request is `!12`, a Linear issue `ENG-12`.
   */
  readonly reference?: string;
  /** At the trailing edge of the title line: what needs attention, if anything. */
  readonly trailing?: ReactNode;
  /** After the age on the meta line: quiet marks such as a linked thread. */
  readonly extras?: ReactNode;
  /** Text only a screen reader gets: the facts the row leaves out of sight. */
  readonly description?: string;
  /**
   * Opens on hover and on keyboard focus of the whole row, so what the row
   * leaves out is not a pointer-only fact.
   */
  readonly tooltip?: ReactNode;
  /**
   * Where the tooltip opens: above the row by default. In the side panel it
   * opens beside the panel, where above the first row it covered the search.
   */
  readonly tooltipSide?: "top" | "left";
  readonly selected: boolean;
  /** How the shell marks the row it has open. */
  readonly selection: "pressed" | "current";
  /** Receives `id`, so a parent can pass one stable callback to every row. */
  readonly id: string;
  readonly onSelect: (id: string) => void;
}

function formatAt(value: string): string {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toLocaleString() : value;
}

/**
 * One item: the title, then one quiet line of where it lives and how old it
 * is. The row is the only control; what opening it does is the caller's.
 */
export const WorkListRow = memo(function WorkListRow(props: WorkListRowProps) {
  const { Icon } = props.state;
  const at = props.updatedAt ?? props.openedAt;
  const forgeState = props.state.forgeState ?? props.state.tone;
  const selection =
    props.selection === "pressed"
      ? { "aria-pressed": props.selected }
      : { "aria-current": props.selected ? ("true" as const) : undefined };
  const button = (
    <OctantButton
      {...selection}
      className="work-list__row"
      onClick={() => props.onSelect(props.id)}
      type="button"
      variant="bare"
    >
      <span
        aria-label={props.state.label}
        className="work-list__state"
        data-forge-state={forgeState}
        data-pr-state={props.state.tone}
        data-state={props.state.tone}
        role="img"
      >
        <Icon aria-hidden="true" size={16} />
      </span>
      <span className="work-list__title" title={props.title}>
        {props.title}
      </span>
      <span className="work-list__status-cell">{props.trailing}</span>
      <span className="work-list__meta">
        {props.repository === undefined ? null : (
          <span className="work-list__meta-text">{props.repository}</span>
        )}
        <span className="work-list__meta-text">{props.author}</span>
        {at === undefined ? null : (
          <time
            className="work-list__meta-text"
            dateTime={at}
            title={props.updatedAt === undefined ? `Opened ${formatAt(at)}` : formatAt(at)}
          >
            {compactRelativeTimeLabel(at)}
          </time>
        )}
        {props.extras}
      </span>
      {/* An identifier is a name, not a count of the state, so it keeps the
          meta ink and the glyph alone carries the colour. */}
      <span
        className="work-list__number"
        {...(props.number === undefined ? {} : { "data-forge-state": forgeState })}
      >
        {props.reference ?? (props.number === undefined ? null : `#${String(props.number)}`)}
      </span>
      {props.description === undefined ? null : (
        <span className="sr-only">{props.description}</span>
      )}
    </OctantButton>
  );
  return props.tooltip === undefined ? (
    button
  ) : (
    <OctantTooltip label={props.tooltip} side={props.tooltipSide ?? "top"}>
      {button}
    </OctantTooltip>
  );
});

export function WorkList(props: { readonly ariaLabel?: string; readonly children: ReactNode }) {
  return (
    <ul
      {...(props.ariaLabel === undefined ? {} : { "aria-label": props.ariaLabel })}
      className="work-list__list"
    >
      {props.children}
    </ul>
  );
}

/** A repository's slim header: its name, the count, any marks, then its menu. */
export function WorkListGroup(props: {
  readonly title: string;
  readonly count: number;
  /** Quiet marks beside the count, such as a permission that is on. */
  readonly marks?: ReactNode;
  /** The group's "..." menu, at the trailing edge. */
  readonly menu?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <section aria-label={props.title} className="work-list__group">
      <div className="work-list__group-head">
        <h2 className="work-list__group-title">{props.title}</h2>
        <span className="oct-meta work-list__group-count">{props.count}</span>
        {props.marks}
        {props.menu}
      </div>
      {props.children}
    </section>
  );
}

/**
 * A header icon button that opens a menu, with a tooltip. `active` puts a dot
 * on it: a narrowing filter or a permission that is on says so while the menu
 * is closed. With `word` it is a 28px word button after its glyph, as the
 * Inbox writes its Filter, and the word names it so no tooltip repeats it.
 */
export function WorkListMenuTrigger(props: {
  readonly label: string;
  readonly tooltip: string;
  readonly active?: boolean;
  readonly word?: string;
  readonly children: ReactNode;
}) {
  if (props.word !== undefined) {
    return (
      <OctantMenuTrigger
        aria-label={props.label}
        className={`${octantButtonClassName({ variant: "secondary", size: "default" })} work-list__icon-button`}
      >
        {props.children}
        <span>{props.word}</span>
        {props.active === true ? (
          <OctantStatusDot className="work-list__active-dot" small tone="accent" />
        ) : null}
      </OctantMenuTrigger>
    );
  }
  return (
    <OctantTooltip label={props.tooltip}>
      <OctantMenuTrigger
        aria-label={props.label}
        className={`${octantButtonClassName({ variant: "ghost", size: "icon" })} work-list__icon-button`}
      >
        {props.children}
        {props.active === true ? (
          <OctantStatusDot className="work-list__active-dot" small tone="accent" />
        ) : null}
      </OctantMenuTrigger>
    </OctantTooltip>
  );
}

/** Sort by one of the options and, where the data supports it, group by repository. */
export function WorkListSortMenu<T extends string>(props: {
  readonly label: string;
  /** Writes the trigger as a word button ("Sort") rather than a bare glyph. */
  readonly word?: string;
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly value: T;
  readonly onValueChange: (value: T) => void;
  /** Absent where grouping by repository means nothing (one repository). */
  readonly grouped?: boolean;
  readonly onGroupedChange?: (grouped: boolean) => void;
}) {
  return (
    <OctantMenuRoot>
      <WorkListMenuTrigger
        label={props.label}
        tooltip="Sort and group"
        {...(props.word === undefined ? {} : { word: props.word })}
      >
        <ArrowUpDown aria-hidden="true" size={16} />
      </WorkListMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end" className="outline-none window-no-drag">
          <OctantMenuPopup aria-label={props.label} className="min-w-[14rem]">
            <OctantMenuGroup>
              <OctantMenuGroupLabel>Sort by</OctantMenuGroupLabel>
              <OctantMenuRadioGroup
                onValueChange={(value) => {
                  const next = props.options.find((option) => option.value === value);
                  if (next !== undefined) props.onValueChange(next.value);
                }}
                value={props.value}
              >
                {props.options.map((option) => (
                  <OctantMenuRadioItem
                    closeOnClick
                    key={option.value}
                    label={option.label}
                    value={option.value}
                  >
                    {option.label}
                  </OctantMenuRadioItem>
                ))}
              </OctantMenuRadioGroup>
            </OctantMenuGroup>
            {props.onGroupedChange === undefined ? null : (
              <>
                <OctantMenuSeparator />
                <OctantMenuCheckboxItem
                  checked={props.grouped === true}
                  closeOnClick={false}
                  label="Group by repository"
                  onCheckedChange={(checked) => props.onGroupedChange?.(checked)}
                >
                  Group by repository
                </OctantMenuCheckboxItem>
              </>
            )}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

/**
 * The Repository control both lists share: a menu of every repository with its
 * count, several of which may be chosen. No choice is "All repositories". The
 * trigger has one fixed width and ellipsises its words, so choosing never
 * resizes it or moves what sits beside it.
 */
export function WorkListRepositoryMenu(props: {
  readonly options: ReadonlyArray<{ readonly key: string; readonly count: number }>;
  readonly selected: ReadonlyArray<string>;
  readonly onChange: (selected: ReadonlyArray<string>) => void;
}) {
  const { selected } = props;
  const words =
    selected.length === 0
      ? "All repositories"
      : selected.length === 1
        ? (selected[0] ?? "")
        : `${String(selected.length)} repositories`;
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger
        aria-label={`Repository: ${words}`}
        className={`${octantButtonClassName({ variant: "ghost", size: "sm" })} work-list__repository-trigger`}
        data-active={selected.length > 0 ? "true" : undefined}
      >
        <span className="work-list__repository-words">{words}</span>
        <ChevronDown aria-hidden="true" size={16} />
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end">
          <OctantMenuPopup aria-label="Repository" className="work-list__repository-popup">
            <OctantMenuCheckboxItem
              checked={selected.length === 0}
              closeOnClick={false}
              label="All repositories"
              onCheckedChange={() => props.onChange([])}
            >
              All repositories
            </OctantMenuCheckboxItem>
            <OctantMenuSeparator />
            {props.options.map((option) => (
              <OctantMenuCheckboxItem
                checked={selected.includes(option.key)}
                closeOnClick={false}
                key={option.key}
                label={`${option.key} (${String(option.count)})`}
                onCheckedChange={(checked) =>
                  props.onChange(
                    checked
                      ? [...selected, option.key]
                      : selected.filter((key) => key !== option.key),
                  )
                }
              >
                <span className="work-list__repository-name">{option.key}</span>
                <span className="oct-meta work-list__repository-count">{option.count}</span>
              </OctantMenuCheckboxItem>
            ))}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}
