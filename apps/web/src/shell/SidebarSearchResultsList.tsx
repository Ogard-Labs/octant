import "../styles/sidebar-search-results.css";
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
 * The results stand where the Project list stood, one row a thread: its title
 * and state, its Project, and up to two lines that matched. The open thread
 * keeps the open row's fill and the row the keyboard is on gets an edge, so
 * the two never read as one.
 */
export function SidebarSearchResultsList(props: {
  readonly search: SidebarThreadSearchModel;
  readonly results: SidebarSearchResults;
  readonly cursor: SidebarSearchCursor;
}) {
  const { search, results, cursor } = props;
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
