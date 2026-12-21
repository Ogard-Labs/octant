import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import type { SidebarThreadRowState } from "../projects/SidebarThreadRowContent";
import { isApplePlatform } from "../platform";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantListboxInput, useOctantListbox } from "../ui/base/OctantListbox";
import { Search, X } from "../ui/icons";
import { IconButton } from "./IconButton";
import type {
  buildSidebarSearchResults,
  BuildSidebarSearchResultsInput,
  SidebarSearchResults,
  SidebarSearchRow,
} from "./threadSearchViewModel";
import {
  useTranscriptSearch,
  type TranscriptSearchOptions,
  type TranscriptSearchStatus,
} from "./useTranscriptSearch";

/** The sidebar's thread search: its text, its results, and where a result goes. */
export interface SidebarThreadSearchModel {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  /** Absent until the code that builds the results has loaded. */
  readonly results?: SidebarSearchResults;
  /** Whether the host's message search is still answering, answered, or could not. */
  readonly contentStatus: TranscriptSearchStatus | "updating";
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

/**
 * The code that builds the sidebar's results, loaded on the first search and
 * not with the window, which keeps the window's first load within the budget
 * in scripts/initial-renderer-budget.json. Absent until it has loaded.
 */
function useSidebarSearchBuilder(searching: boolean): typeof buildSidebarSearchResults | undefined {
  const [build, setBuild] = useState<typeof buildSidebarSearchResults | undefined>(undefined);
  const loaded = build !== undefined;
  useEffect(() => {
    if (!searching || loaded) return;
    let current = true;
    void import("./threadSearchViewModel")
      .then((module) => {
        if (current) setBuild(() => module.buildSidebarSearchResults);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [loaded, searching]);
  return build;
}

/** Keep the entire visible list, including local matches, while the next query runs. */
export function useSidebarSearchListing(input: {
  readonly search: TranscriptSearchOptions["search"];
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly threads: BuildSidebarSearchResultsInput["threads"];
  readonly projects: BuildSidebarSearchResultsInput["projects"];
  /** When filtering to coordinators, host hits must belong to a listed row. */
  readonly listedKeys?: ReadonlyMap<string, unknown>;
  readonly delayMs?: number;
}): Pick<SidebarThreadSearchModel, "query" | "onQueryChange" | "results" | "contentStatus"> {
  const { query, search, threads, projects, listedKeys } = input;
  const searching = query.trim() !== "";
  const build = useSidebarSearchBuilder(searching);
  const content = useTranscriptSearch({
    search,
    query,
    enabled: searching,
    delayMs: input.delayMs ?? 150,
    minLength: 2,
  });
  const [previous, setPrevious] = useState<{
    readonly search: TranscriptSearchOptions["search"];
    readonly results: SidebarSearchResults;
    readonly listedKeys: typeof listedKeys;
  }>();
  // A new search function means the mode or Project scope changed. Never
  // paint the previous scope, even for the render before effects run.
  const held =
    content.status === "loading" &&
    previous?.search === search &&
    previous.listedKeys === listedKeys
      ? previous.results
      : undefined;
  const results = useMemo(() => {
    if (!searching || held !== undefined) return held;
    return build?.({
      query,
      threads,
      projects,
      contentHits:
        listedKeys === undefined
          ? content.hits
          : content.hits.filter(
              (hit) => hit.mode !== undefined && listedKeys.has(`${hit.mode}:${hit.threadId}`),
            ),
      contentTruncated: content.truncated,
    });
  }, [
    held,
    searching,
    build,
    query,
    threads,
    projects,
    listedKeys,
    content.hits,
    content.truncated,
  ]);
  return {
    query,
    onQueryChange: (next) => {
      setPrevious(
        next.trim() !== "" && results !== undefined && results.threadCount > 0
          ? { search, results, listedKeys }
          : undefined,
      );
      input.onQueryChange(next);
    },
    ...(results === undefined ? {} : { results }),
    contentStatus: held === undefined ? content.status : "updating",
  };
}

export const RESULTS_ID = "sidebar-search-results";
export const SHOW_ALL_KEY = "show-all";

export function optionId(key: string): string {
  return `sidebar-search-option-${key.replaceAll(":", "-")}`;
}

/** Every result the keyboard can land on, in the order they are drawn. */
export function optionKeys(results: SidebarSearchResults): ReadonlyArray<string> {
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

/** A key that means the person is searching, not passing through on Tab. */
function opensField(event: KeyboardEvent<HTMLInputElement>): boolean {
  if (event.key === "Enter" || event.key === "ArrowDown") return true;
  // Space and every printable character are one-character keys.
  return event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey;
}

export function SidebarSearchField(props: {
  readonly search: SidebarThreadSearchModel;
  readonly cursor: SidebarSearchCursor;
  /** Focus and select the field when explicitly opened via toggle or shortcut. */
  readonly autoFocus?: boolean;
  /** Monotonic counter from explicit focus actions (toggle click or shortcut). */
  readonly focusTick?: number;
  /** Notifies the parent once a pending auto-focus request has been consumed. */
  readonly onAutoFocusConsumed?: () => void;
  /**
   * Whether the person is using the search: a press on it, the thread-search
   * key, or typing, Enter, Space or Down in it. Leaving the field, or the
   * field going away, ends it.
   */
  readonly onOpenChange?: (open: boolean) => void;
  readonly onDismiss: () => void;
}) {
  const { search, cursor } = props;
  const onOpenChange = useRef(props.onOpenChange);
  onOpenChange.current = props.onOpenChange;
  // A field taken away while it has the keyboard fires no blur, which left the
  // head open with the Project scope hidden.
  useEffect(() => () => onOpenChange.current?.(false), []);
  const inputRef = useRef<HTMLInputElement>(null);
  const shortcut = useActionShortcut("thread-search");
  const searching = search.query.trim() !== "";
  const keys =
    searching && search.contentStatus !== "updating" && search.results !== undefined
      ? optionKeys(search.results)
      : [];
  const activeIndex = cursor.activeKey === undefined ? -1 : keys.indexOf(cursor.activeKey);
  const activeKey = activeIndex < 0 ? undefined : keys[activeIndex];

  const onAutoFocusConsumed = useRef(props.onAutoFocusConsumed);
  onAutoFocusConsumed.current = props.onAutoFocusConsumed;

  useEffect(() => {
    if (props.autoFocus !== true) return;
    onOpenChange.current?.(true);
    inputRef.current?.focus();
    inputRef.current?.select();
    onAutoFocusConsumed.current?.();
  }, [props.autoFocus, props.focusTick]);

  const handledFocusTick = useRef(props.focusTick);
  useEffect(() => {
    if (props.focusTick === undefined || props.focusTick === handledFocusTick.current) return;
    handledFocusTick.current = props.focusTick;
    if (props.autoFocus === true) return;
    onOpenChange.current?.(true);
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [props.autoFocus, props.focusTick]);

  // A request made before this field was drawn is not a request to it: the
  // sidebar redraws on a mode change and must not take the keyboard then.
  const handledFocusRequest = useRef(search.focusRequest);
  useEffect(() => {
    if (search.focusRequest === handledFocusRequest.current) return;
    handledFocusRequest.current = search.focusRequest;
    onOpenChange.current?.(true);
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [search.focusRequest]);

  const activate = (key: string | undefined): void => {
    if (key === SHOW_ALL_KEY) {
      search.onShowAll(search.query);
      return;
    }
    const row =
      key === undefined || search.results === undefined ? undefined : rowFor(search.results, key);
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
    if (opensField(event)) props.onOpenChange?.(true);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (search.query !== "") search.onQueryChange("");
      else {
        props.onDismiss();
        props.onOpenChange?.(false);
      }
      return;
    }
    if (event.key === "Enter") {
      if (!searching) return;
      event.preventDefault();
      if (search.contentStatus === "updating") return;
      if (activeKey !== undefined) activate(activeKey);
      else if (keys.length > 0) activate(keys[0]);
      else search.onShowAll(search.query);
      return;
    }
    listbox.handleKeyDown(event);
  };

  return (
    <div
      className="sidebar-search"
      onBlur={(event) => {
        // Moving from the field to its own Clear keeps the field open.
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        props.onOpenChange?.(false);
      }}
      onPointerDown={() => props.onOpenChange?.(true)}
      role="search"
    >
      <Search aria-hidden="true" className="sidebar-search__icon" size={16} />
      <OctantListboxInput
        activeDescendantId={activeKey === undefined ? undefined : optionId(activeKey)}
        aria-label="Search threads"
        autoComplete="off"
        className="sidebar-search__field"
        controlsId={RESULTS_ID}
        expanded={searching}
        onChange={(event) => {
          props.onOpenChange?.(true);
          search.onQueryChange(event.currentTarget.value);
        }}
        onKeyDown={onKeyDown}
        // Off the Mac the key hint reads "Ctrl+Shift+K", which ran into "Search
        // threads" at the sidebar's default width; the field's name stays whole.
        placeholder={isApplePlatform() ? "Search threads" : "Search"}
        ref={inputRef}
        spellCheck={false}
        unstyled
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
