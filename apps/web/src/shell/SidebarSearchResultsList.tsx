import "../styles/sidebar-search-results.css";
import { useLayoutEffect, useRef } from "react";
import { ProjectMark } from "../projects/ProjectMark";
import type { SidebarThreadRowState } from "../projects/SidebarThreadRowContent";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantListbox, OctantListboxOption } from "../ui/base/OctantListbox";
import { StatusMark } from "../ui/StatusMark";
import { highlightedSnippet } from "./highlightedSnippet";
import type { ThreadSearchMatchRange } from "./threadSearchViewModel";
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
 * The results stand where the Project list stood, one row a thread as the list
 * draws it, its title and state over its Project, then up to two lines that
 * matched. The open thread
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
      query={search.query}
      row={each}
      state={search.stateOf?.(each)}
      {...(search.now === undefined ? {} : { now: search.now })}
    />
  );
  return (
    <section aria-label="Search results" className="sidebar-search-results">
      <p aria-atomic="true" aria-live="polite" className="sidebar-search-results__count">
        {status ??
          (empty ? (
            <>
              No threads match.{" "}
              <OctantButton
                onClick={() => {
                  document.querySelector<HTMLInputElement>(".sidebar-search__field")?.focus();
                  search.onQueryChange("");
                }}
                type="button"
                variant="link"
              >
                Clear search
              </OctantButton>
            </>
          ) : (
            countLine(results)
          ))}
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

/**
 * Where the words searched for stand in a Project's name. The host marks
 * matches in a title and a message; a thread found by its Project's name alone
 * showed no mark at all, so the row did not say why it was listed. Only such a
 * row marks its Project (`projectMarks`): marked on every row the query named
 * the Project, six "Canvas fixtures" marks pointed at nothing.
 */
export function projectNameMatches(
  name: string,
  query: string,
): ReadonlyArray<ThreadSearchMatchRange> {
  const lower = name.toLocaleLowerCase();
  const found: Array<ThreadSearchMatchRange> = [];
  for (const term of query.toLocaleLowerCase().split(/\s+/)) {
    if (term === "") continue;
    for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, at + term.length)) {
      found.push({ start: at, end: at + term.length });
    }
  }
  const ranges: Array<ThreadSearchMatchRange> = [];
  for (const range of found.sort((left, right) => left.start - right.start)) {
    const last = ranges.at(-1);
    if (last !== undefined && range.start <= last.end) {
      ranges[ranges.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    } else {
      ranges.push(range);
    }
  }
  return ranges;
}

/** The Project's marks, only on a row whose title and lines hold no match. */
export function projectMarks(
  row: Pick<SidebarSearchRow, "folderLabel" | "titleMatches" | "lines">,
  query: string,
): ReadonlyArray<ThreadSearchMatchRange> {
  const matchedElsewhere =
    row.titleMatches.length > 0 || row.lines.some((line) => line.matchRanges.length > 0);
  return matchedElsewhere ? [] : projectNameMatches(row.folderLabel, query);
}

/** The state as the thread's own row in the list draws it: its mark and its word. */
function ResultState({ state }: { readonly state: SidebarThreadRowState }) {
  return (
    <span className="sidebar-search-result__state" data-status={state.status} title={state.text}>
      <StatusMark state={state} />
      <span aria-hidden="true">{state.word}</span>
      <span className="sr-only">{state.text}</span>
    </span>
  );
}

function SidebarSearchResult(props: {
  readonly query: string;
  readonly row: SidebarSearchRow;
  readonly active: boolean;
  readonly open: boolean;
  readonly state: SidebarThreadRowState | undefined;
  readonly now?: number;
  readonly onOpen: (() => void) | undefined;
  readonly onPoint: (() => void) | undefined;
}) {
  const { row, state } = props;
  const age = state?.age ?? threadRowShortAge(row.updatedAt, props.now);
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
        <span className="sidebar-search-result__title">
          {highlightedSnippet(row.title, row.titleMatches, "sidebar-search-result__mark")}
        </span>
      </span>
      <span className="sidebar-search-result__place">
        {state === undefined ? null : <ResultState state={state} />}
        <ProjectMark
          name={row.folderLabel}
          size={16}
          {...(row.projectId === undefined ? {} : { projectId: row.projectId })}
        />
        <span className="sidebar-search-result__folder">
          {highlightedSnippet(
            row.folderLabel,
            projectMarks(row, props.query),
            "sidebar-search-result__mark",
          )}
        </span>
        {age === undefined ? null : <span className="sidebar-search-result__age">{age}</span>}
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
