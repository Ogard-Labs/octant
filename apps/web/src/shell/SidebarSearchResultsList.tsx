import "../styles/sidebar-search-results.css";
import { useLayoutEffect, useRef } from "react";
import { ProjectMark } from "../projects/ProjectMark";
import type { SidebarThreadRowState } from "../projects/SidebarThreadRowContent";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import { OctantListbox, OctantListboxOption } from "../ui/base/OctantListbox";
import { highlightedSnippet } from "./highlightedSnippet";
import {
  optionId,
  optionKeys,
  RESULTS_ID,
  SHOW_ALL_KEY,
  type SidebarSearchCursor,
  type SidebarThreadSearchModel,
} from "./SidebarThreadSearch";
import type { SidebarSearchResults, SidebarSearchRow } from "./threadSearchViewModel";

function countLine(results: SidebarSearchResults): string {
  const threads = `${results.threadCount} thread${results.threadCount === 1 ? "" : "s"}`;
  const matches = results.truncated
    ? `${results.matchCount}+ matches`
    : `${results.matchCount} match${results.matchCount === 1 ? "" : "es"}`;
  return `${threads} · ${matches}`;
}

/**
 * The results stand where the Project list stood, one row a thread: its Project
 * and state, its title, and up to two lines that matched. The open thread
 * keeps the open row's fill and the row the keyboard is on gets an edge, so
 * the two never read as one.
 */
export function SidebarSearchResultsList(props: {
  readonly search: SidebarThreadSearchModel;
  readonly results: SidebarSearchResults;
  readonly cursor: SidebarSearchCursor;
}) {
  const { search, results, cursor } = props;
  const updating = search.contentStatus === "updating";
  const keys = updating ? [] : optionKeys(results);
  const activeKey =
    cursor.activeKey !== undefined && keys.includes(cursor.activeKey)
      ? cursor.activeKey
      : undefined;
  // The combobox scrolls when its active descendant changes. New excerpts or
  // reordered results can also move the same descendant out of view.
  const previousResults = useRef(results);
  useLayoutEffect(() => {
    if (previousResults.current === results) return;
    previousResults.current = results;
    if (activeKey !== undefined) {
      document.getElementById(optionId(activeKey))?.scrollIntoView?.({ block: "nearest" });
    }
  }, [activeKey, results]);
  const empty = results.threadCount === 0;
  const status = updating
    ? "Updating matches…"
    : search.contentStatus === "loading"
      ? "Searching messages…"
      : search.contentStatus === "unavailable"
        ? "Message search is unavailable."
        : undefined;
  const row = (each: SidebarSearchRow) => (
    <SidebarSearchResult
      active={each.key === activeKey}
      key={each.key}
      onOpen={updating ? undefined : () => search.onOpen(each)}
      onPoint={updating ? undefined : () => cursor.setActiveKey(each.key)}
      open={each.key === search.openThreadKey}
      row={each}
      state={search.stateOf?.(each)}
      {...(search.now === undefined ? {} : { now: search.now })}
    />
  );
  return (
    <section aria-label="Search results" className="sidebar-search-results">
      <p aria-atomic="true" aria-live="polite" className="sidebar-search-results__count">
        {status ?? (empty ? "No threads match" : countLine(results))}
      </p>
      <OctantListbox
        aria-busy={updating || search.contentStatus === "loading"}
        inert={updating}
        activeDescendantId={activeKey === undefined ? undefined : optionId(activeKey)}
        aria-label="Threads that match"
        className="sidebar-search-results__list"
        scrollActiveIntoView={false}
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
            onClick={updating ? undefined : () => search.onShowAll(search.query)}
            onMouseMove={updating ? undefined : () => cursor.setActiveKey(SHOW_ALL_KEY)}
            selected={activeKey === SHOW_ALL_KEY}
          >
            More matches: show all
          </OctantListboxOption>
        ) : null}
      </OctantListbox>
      {empty ? null : (
        <p aria-hidden="true" className="sidebar-search-results__foot">
          {updating ? "Esc clears" : "Enter opens · Esc clears"}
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
  readonly onOpen: (() => void) | undefined;
  readonly onPoint: (() => void) | undefined;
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
      <span className="sidebar-search-result__place">
        <ProjectMark
          name={row.folderLabel}
          {...(row.projectId === undefined ? {} : { projectId: row.projectId })}
        />
        {/* Unmarked: the words stand in the Project's name for all to read, and
            a mark on every row the query named it pointed at nothing. */}
        <span className="sidebar-search-result__folder">{row.folderLabel}</span>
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
      <span className="sidebar-search-result__title">
        {highlightedSnippet(row.title, row.titleMatches, "sidebar-search-result__mark")}
      </span>
      {row.lines.map((line, index) => (
        <span className="sidebar-search-result__line" key={index}>
          {line.source === undefined ? null : (
            <span className="sidebar-search-result__source">{line.source}</span>
          )}
          {highlightedSnippet(line.text, line.matchRanges, "sidebar-search-result__mark")}
        </span>
      ))}
      {/* A row with no matched line keeps that line's room, so every result
          stands as tall as its neighbours. */}
      {row.lines.length > 0 ? null : (
        <span aria-hidden="true" className="sidebar-search-result__line">
          {"\u00a0"}
        </span>
      )}
      {row.moreMatches === 0 ? null : (
        <span className="sidebar-search-result__more">
          {`+${row.moreMatches} more match${row.moreMatches === 1 ? "" : "es"}`}
        </span>
      )}
    </OctantListboxOption>
  );
}
