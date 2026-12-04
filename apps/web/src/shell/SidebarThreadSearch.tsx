import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import { ProjectMark } from "../projects/ProjectMark";
import type { SidebarThreadRowState } from "../projects/SidebarThreadRowContent";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import { OctantKbd } from "../ui/base/OctantKbd";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";
import { Search, X } from "../ui/icons";
import { highlightedSnippet } from "./highlightedSnippet";
import { IconButton } from "./IconButton";
import type { SidebarSearchResults, SidebarSearchRow } from "./threadSearchViewModel";
import type { TranscriptSearchStatus } from "./useTranscriptSearch";

/** The sidebar's thread search: its text, its results, and where a result goes. */
export interface SidebarThreadSearchModel {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly results: SidebarSearchResults;
  /** Whether the host's message search is still answering, answered, or could not. */
  readonly contentStatus: TranscriptSearchStatus;
  /** `mode:threadId` of the thread the workspace shows, which reads as open. */
  readonly openThreadKey?: string;
  readonly onOpen: (row: SidebarSearchRow) => void;
  /** Hands the text to the full search, which searches every mode. */
  readonly onShowAll: (query: string) => void;
  /** Each new number focuses the field and selects its text. */
  readonly focusRequest?: number;
  /** A listed thread's live state; a thread without one shows its age. */
  readonly stateOf?: (row: SidebarSearchRow) => SidebarThreadRowState | undefined;
  /** The clock a row's age reads; absent reads the time of drawing. */
  readonly now?: number;
}

/**
 * Which result the keyboard is on. It is held by the row's key, not its place,
 * because the host's answer lands after the title matches and moves rows: held
 * by place, the keyboard would jump to whichever thread took that place.
 * Changing the text clears it, so Enter opens the first result of what was
 * just typed.
 */
export interface SidebarSearchCursor {
  readonly activeKey: string | undefined;
  readonly setActiveKey: (key: string | undefined) => void;
}

export function useSidebarSearchCursor(query: string): SidebarSearchCursor {
  const [held, setHeld] = useState<{ readonly query: string; readonly key?: string }>({ query });
  const setActiveKey = useCallback(
    (key: string | undefined) => setHeld(key === undefined ? { query } : { query, key }),
    [query],
  );
  return { activeKey: held.query === query ? held.key : undefined, setActiveKey };
}

const RESULTS_ID = "sidebar-search-results";
const SHOW_ALL_KEY = "show-all";

function optionId(key: string): string {
  return `sidebar-search-option-${key.replaceAll(":", "-")}`;
}

/** Every result the keyboard can land on, in the order they are drawn. */
function optionKeys(results: SidebarSearchResults): ReadonlyArray<string> {
  return [
    ...results.live.map((row) => row.key),
    ...results.archived.map((row) => row.key),
    ...(results.truncated ? [SHOW_ALL_KEY] : []),
  ];
}

function rowFor(results: SidebarSearchResults, key: string): SidebarSearchRow | undefined {
  return (
    results.live.find((row) => row.key === key) ?? results.archived.find((row) => row.key === key)
  );
}

export function SidebarSearchField(props: {
  readonly search: SidebarThreadSearchModel;
  readonly cursor: SidebarSearchCursor;
}) {
  const { search, cursor } = props;
  const inputRef = useRef<HTMLInputElement>(null);
  const shortcut = useActionShortcut("thread-search");
  const searching = search.query.trim() !== "";
  const keys = searching ? optionKeys(search.results) : [];
  const activeIndex = cursor.activeKey === undefined ? -1 : keys.indexOf(cursor.activeKey);
  const activeKey = activeIndex < 0 ? undefined : keys[activeIndex];

  // A request made before this field was drawn is not a request to it: the
  // sidebar redraws on a mode change and must not take the keyboard then.
  const handledFocusRequest = useRef(search.focusRequest);
  useEffect(() => {
    if (search.focusRequest === handledFocusRequest.current) return;
    handledFocusRequest.current = search.focusRequest;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [search.focusRequest]);

  const activate = (key: string | undefined): void => {
    if (key === SHOW_ALL_KEY) {
      search.onShowAll(search.query);
      return;
    }
    const row = key === undefined ? undefined : rowFor(search.results, key);
    if (row !== undefined) search.onOpen(row);
  };
  const listbox = useOctantListbox({
    count: keys.length,
    activeIndex,
    onActiveIndexChange: (index) => cursor.setActiveKey(keys[index]),
    loop: false,
    // Home and End move the caret until there are results to move through.
    allowHomeEnd: keys.length > 0,
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (search.query !== "") search.onQueryChange("");
      else event.currentTarget.blur();
      return;
    }
    if (event.key === "Enter") {
      if (!searching) return;
      event.preventDefault();
      if (activeKey !== undefined) activate(activeKey);
      else if (keys.length > 0) activate(keys[0]);
      else search.onShowAll(search.query);
      return;
    }
    listbox.handleKeyDown(event);
  };

  return (
    <div className="sidebar-search" role="search">
      <Search aria-hidden="true" className="sidebar-search__icon" size={14} />
      <OctantListboxInput
        activeDescendantId={activeKey === undefined ? undefined : optionId(activeKey)}
        aria-label="Search threads"
        autoComplete="off"
        className="sidebar-search__field"
        controlsId={RESULTS_ID}
        expanded={searching}
        onChange={(event) => search.onQueryChange(event.currentTarget.value)}
        onKeyDown={onKeyDown}
        placeholder="Search threads"
        ref={inputRef}
        spellCheck={false}
        value={search.query}
      />
      {search.query === "" ? (
        shortcut === undefined ? null : (
          <OctantKbd className="sidebar-search__hint" decorative form="bare">
            {shortcut}
          </OctantKbd>
        )
      ) : (
        <IconButton
          className="sidebar-search__clear"
          icon={X}
          label="Clear search"
          onClick={() => {
            search.onQueryChange("");
            inputRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function countLine(results: SidebarSearchResults): string {
  const threads = `${results.threadCount} thread${results.threadCount === 1 ? "" : "s"}`;
  const matches = results.truncated
    ? `${results.matchCount}+ matches`
    : `${results.matchCount} match${results.matchCount === 1 ? "" : "es"}`;
  return `${threads} · ${matches}`;
}

/**
 * The results stand where the Project list stood, one row a thread: its title
 * and state, its Project, and up to two lines that matched. The open thread
 * keeps the open row's fill and the row the keyboard is on gets an edge, so
 * the two never read as one.
 */
export function SidebarSearchResultsList(props: {
  readonly search: SidebarThreadSearchModel;
  readonly cursor: SidebarSearchCursor;
}) {
  const { search, cursor } = props;
  const { results } = search;
  const keys = optionKeys(results);
  const activeKey =
    cursor.activeKey !== undefined && keys.includes(cursor.activeKey)
      ? cursor.activeKey
      : undefined;
  const empty = results.threadCount === 0;
  const status =
    search.contentStatus === "loading"
      ? "Searching messages…"
      : search.contentStatus === "unavailable"
        ? "Message search is unavailable."
        : undefined;
  const row = (each: SidebarSearchRow) => (
    <SidebarSearchResult
      active={each.key === activeKey}
      key={each.key}
      onOpen={() => search.onOpen(each)}
      onPoint={() => cursor.setActiveKey(each.key)}
      open={each.key === search.openThreadKey}
      row={each}
      state={search.stateOf?.(each)}
      {...(search.now === undefined ? {} : { now: search.now })}
    />
  );
  return (
    <section aria-label="Search results" className="sidebar-search-results">
      <p aria-atomic="true" aria-live="polite" className="sidebar-search-results__count">
        {empty ? (status ?? "No threads match") : countLine(results)}
      </p>
      {status === undefined || empty ? null : (
        <p className="sidebar-search-results__note" role="note">
          {status}
        </p>
      )}
      <OctantListbox
        activeDescendantId={activeKey === undefined ? undefined : optionId(activeKey)}
        aria-label="Threads that match"
        className="sidebar-search-results__list"
        id={RESULTS_ID}
      >
        {results.live.map(row)}
        {results.archived.length === 0 ? null : (
          <div aria-label="Archived" className="sidebar-search-results__group" role="group">
            <p aria-hidden="true" className="sidebar-search-results__heading">
              Archived
            </p>
            {results.archived.map(row)}
          </div>
        )}
        {results.truncated ? (
          <OctantListboxOption
            as="div"
            className="sidebar-search-results__show-all"
            data-active={activeKey === SHOW_ALL_KEY}
            id={optionId(SHOW_ALL_KEY)}
            onClick={() => search.onShowAll(search.query)}
            onMouseMove={() => cursor.setActiveKey(SHOW_ALL_KEY)}
            selected={activeKey === SHOW_ALL_KEY}
          >
            More matches: show all
          </OctantListboxOption>
        ) : null}
      </OctantListbox>
      {empty ? null : (
        <p aria-hidden="true" className="sidebar-search-results__foot">
          Enter opens · Esc clears
        </p>
      )}
    </section>
  );
}

function SidebarSearchResult(props: {
  readonly row: SidebarSearchRow;
  readonly active: boolean;
  readonly open: boolean;
  readonly state: SidebarThreadRowState | undefined;
  readonly now?: number;
  readonly onOpen: () => void;
  readonly onPoint: () => void;
}) {
  const { row, state } = props;
  const age = state === undefined ? threadRowShortAge(row.updatedAt, props.now) : undefined;
  return (
    <OctantListboxOption
      as="div"
      className="sidebar-search-result"
      data-active={props.active}
      data-archived={row.archived}
      data-open={props.open ? "true" : undefined}
      id={optionId(row.key)}
      onClick={props.onOpen}
      onMouseMove={props.onPoint}
      selected={props.active}
    >
      <span className="sidebar-search-result__head">
        <span className="sidebar-search-result__title">{row.title}</span>
        {state === undefined ? (
          age === undefined ? null : (
            <span className="sidebar-search-result__age">{age}</span>
          )
        ) : (
          <span className="sidebar-search-result__state" data-status={state.status}>
            {state.text}
          </span>
        )}
      </span>
      <span className="sidebar-search-result__place">
        <ProjectMark
          name={row.folderLabel}
          {...(row.projectId === undefined ? {} : { projectId: row.projectId })}
        />
        <span className="sidebar-search-result__folder">{row.folderLabel}</span>
      </span>
      {row.lines.map((line, index) => (
        <span className="sidebar-search-result__line" key={index}>
          {line.source === undefined ? null : (
            <span className="sidebar-search-result__source">{line.source}</span>
          )}
          {highlightedSnippet(line.text, line.matchRanges, "sidebar-search-result__mark")}
        </span>
      ))}
      {row.moreMatches === 0 ? null : (
        <span className="sidebar-search-result__more">
          {`+${row.moreMatches} more match${row.moreMatches === 1 ? "" : "es"}`}
        </span>
      )}
    </OctantListboxOption>
  );
}
