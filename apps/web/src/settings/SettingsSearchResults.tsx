import { useEffect, useMemo, useRef, useState } from "react";
import type { SettingsDeepLink, SettingsSectionId } from "@octant/contracts";
import { OctantListbox, OctantListboxOption, useOctantListbox } from "../ui/base/OctantListbox";
import { settingsQueryWords, type SettingsRowNeed, type SettingsSearchResult } from "./registry";
import { OctantButton } from "../ui/base/OctantButton";
import { SettingsEmptyRow, scopeLabel } from "./primitives";

export interface SettingsSearchResultsProps {
  readonly query: string;
  readonly results: ReadonlyArray<SettingsSearchResult>;
  readonly sectionLabels: Readonly<Partial<Record<SettingsSectionId, string>>>;
  readonly onSelect: (link: SettingsDeepLink) => void;
  readonly onEscape?: () => void;
  /** A browser window, which draws none of what only the desktop app does. */
  readonly inBrowser?: boolean;
}

/**
 * Search-as-navigation panel.
 *
 * Lists matching settings (and opaque sections) as a keyboard-navigable
 * listbox. Selecting a result opens the section and focuses the exact control
 * via a {@link SettingsDeepLink}. No-results recovery is announced to
 * assistive tech through a `status` region.
 */
export function SettingsSearchResults({
  query,
  results: ranked,
  sectionLabels,
  onSelect,
  onEscape,
  inBrowser = false,
}: SettingsSearchResultsProps) {
  // The scope (This app, This computer) heads its results once instead of
  // riding on every row. Each scope keeps the ranking's order inside it, and
  // the scope of the best result comes first, so Enter still opens it.
  const scopes = useMemo(() => scopeGroups(ranked), [ranked]);
  const results = useMemo(() => scopes.flatMap((group) => group.results), [scopes]);
  // -1 means no option is highlighted yet; the first ArrowDown lands on the
  // top result. When the result set changes (e.g. the user keeps typing), the
  // top result is pre-selected so Enter immediately opens it.
  const [activeIndex, setActiveIndex] = useState(-1);
  const hasMounted = useRef(false);

  // Reset to the top result whenever the result set changes, but not on the
  // initial mount (the user has not interacted yet).
  useEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true;
      return;
    }
    setActiveIndex(results.length === 0 ? -1 : 0);
  }, [results]);

  const listbox = useOctantListbox({
    activeIndex,
    count: results.length,
    getOptionLabel: (index) => {
      const result = results[index];
      return result === undefined ? "" : resultLabel(result);
    },
    onActivate: (index) => {
      const result = results[index];
      if (result !== undefined) onSelect(searchResultLink(result));
    },
    onActiveIndexChange: setActiveIndex,
    onDismiss: onEscape,
    stopEscapePropagation: true,
  });

  const queryWords = settingsQueryWords(query);
  const isEmpty = query.trim() !== "" && results.length === 0;
  if (query.trim() === "") return null;
  // No match says so as every empty list in Settings does: one grey line as
  // a one-row group, with the one way back. A loose 13px line under the title
  // was a look of its own.
  if (isEmpty) {
    return (
      <div className="settings-card-section settings-card-section--open settings-search-results__none">
        <SettingsEmptyRow>
          No settings match.{" "}
          {onEscape === undefined ? null : (
            <OctantButton onClick={onEscape} type="button" variant="link">
              Clear search
            </OctantButton>
          )}
        </SettingsEmptyRow>
      </div>
    );
  }

  return (
    <OctantListbox
      activeDescendantId={listbox.activeIndex < 0 ? undefined : optionId(listbox.activeIndex)}
      aria-label="Settings search results"
      as="ul"
      className="settings-search-results"
      onKeyDown={(event) => {
        listbox.handleKeyDown(event);
      }}
      tabIndex={0}
    >
      {scopes.map((group) => (
        <li
          aria-labelledby={`settings-search-scope-${group.scope}`}
          className="settings-search-results__group"
          key={group.scope}
          role="group"
        >
          <span
            className="settings-search-results__scope"
            id={`settings-search-scope-${group.scope}`}
          >
            {scopeLabel(group.scope)}
          </span>
          <ul className="settings-search-results__group-list" role="none">
            {group.results.map((result) => {
              const index = results.indexOf(result);
              return (
                <OctantListboxOption
                  as="li"
                  className="settings-search-results__option"
                  id={optionId(index)}
                  key={resultKey(result)}
                  onClick={() => onSelect(searchResultLink(result))}
                  // The pointer moves the one lit row: lit on hover beside the
                  // keyboard's row, two rows showed as chosen at once.
                  onMouseMove={() => {
                    if (index !== listbox.activeIndex) setActiveIndex(index);
                  }}
                  selected={index === listbox.activeIndex}
                >
                  <span className="settings-search-results__label">
                    <MatchedLabel label={resultLabel(result)} words={queryWords} />
                  </span>
                  {/* A row names the page it is on; a page needs no note,
                      its name is the result (a "Page" tag beside "in X" on
                      every other row read as a second kind of note). */}
                  {result.kind === "section" ? (
                    <span className="sr-only">, page</span>
                  ) : (
                    <span className="settings-search-results__section">
                      in{" "}
                      <MatchedLabel
                        label={sectionLabels[result.sectionId] ?? result.sectionId}
                        words={queryWords}
                      />
                      {result.through === undefined ? null : ` · matches “${result.through}”`}
                      {needWords(result.needs, inBrowser)}
                    </span>
                  )}
                </OctantListboxOption>
              );
            })}
          </ul>
        </li>
      ))}
    </OctantListbox>
  );
}

/**
 * The result's name with each word the query matched marked whole, so a person
 * sees why it came up. Marking only the typed part split a word in two weights
 * ("Model|s").
 */
function MatchedLabel(props: { readonly label: string; readonly words: ReadonlyArray<string> }) {
  const parts = props.label.split(/([\p{L}\p{N}]+)/u);
  return (
    <>
      {parts.map((part, index) => {
        const lower = part.toLocaleLowerCase();
        const word = props.words.find((candidate) => lower.startsWith(candidate));
        if (word === undefined || word.length === 0) return part;
        return (
          <mark className="settings-search-results__match" key={index}>
            {part}
          </mark>
        );
      })}
    </>
  );
}

type SearchScope = SettingsSearchResult["scope"];

/** The results under each scope, the scopes in the order their best result ranks. */
function scopeGroups(
  results: ReadonlyArray<SettingsSearchResult>,
): ReadonlyArray<{ readonly scope: SearchScope; readonly results: Array<SettingsSearchResult> }> {
  const groups: Array<{
    readonly scope: SearchScope;
    readonly results: Array<SettingsSearchResult>;
  }> = [];
  for (const result of results) {
    const group = groups.find((candidate) => candidate.scope === result.scope);
    if (group === undefined) groups.push({ scope: result.scope, results: [result] });
    else group.results.push(result);
  }
  return groups;
}

/** What a result's row needs before its page draws it, said beside its page. */
function needWords(need: SettingsRowNeed | undefined, inBrowser: boolean): string {
  if (need === "linked-password-manager") return " · needs a linked password manager";
  if (need === "desktop-app" && inBrowser) return " · needs the desktop app";
  return "";
}

function optionId(index: number): string {
  return `settings-search-result-${index}`;
}

function resultKey(result: SettingsSearchResult): string {
  return result.kind === "setting"
    ? `setting:${result.sectionId}:${result.settingId}`
    : `section:${result.sectionId}`;
}

function resultLabel(result: SettingsSearchResult): string {
  return result.label;
}

export function searchResultLink(result: SettingsSearchResult): SettingsDeepLink {
  if (result.kind === "setting") {
    return { section: result.sectionId, setting: result.settingId };
  }
  return { section: result.sectionId };
}
