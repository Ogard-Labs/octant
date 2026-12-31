import "../styles/board.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ThreadBoardPullRequestIdentity } from "@octant/contracts";
import { Check, Filter, SlidersHorizontal, SquareKanban } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import {
  THREAD_BOARD_OPEN_GROUP_ORDER,
  type ThreadBoardGroup,
} from "@octant/domain/thread-board-policy";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { useAnsweredAt, type SurfaceRefresh } from "../surface/SurfaceHeader";
import { StatusMark } from "../ui/StatusMark";
import { lastUsefulView, type ThreadBoardState } from "./threadBoardState";
import { OctantAlert } from "../ui/base/OctantAlert";
import { useHeldBoardPlacement } from "./useHeldBoardPlacement";
import { ThreadBoardCardSlots } from "./ThreadBoardCardSlots";
import { ThreadGroupHeading } from "./ThreadGroupHeading";
import { threadBoardFilterKeeps, type ThreadBoardGrouping } from "./threadBoardGrouping";

/** What an empty board shows once there is something, beside a sidebar that lists more than it. */
export const EMPTY_BOARD_DETAIL =
  "Each one shows here until you settle it, and text conversations stay in the sidebar.";

/** One choice in a board's View: its name and what it can be. */
export interface BoardViewChoice {
  readonly label: string;
  readonly value: string;
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly onChange: (value: string) => void;
}

export const BOARD_GROUPINGS: ReadonlyArray<{
  readonly value: ThreadBoardGrouping;
  readonly label: string;
}> = [
  { value: "status", label: "Status" },
  { value: "project", label: "Project" },
];

/** A choice over a fixed set, so what the control sends back is one of it. */
export function boardViewChoice<TValue extends string>(input: {
  readonly label: string;
  readonly value: TValue;
  readonly options: ReadonlyArray<{ readonly value: TValue; readonly label: string }>;
  readonly onChange: (value: TValue) => void;
}): BoardViewChoice {
  return {
    ...input,
    onChange: (value) => {
      const picked = input.options.find((option) => option.value === value);
      if (picked !== undefined) input.onChange(picked.value);
    },
  };
}

/**
 * Which lanes a status board draws: Focus leaves the empty ones out, All
 * columns draws every one. No such choice under Project grouping or in the
 * List layout, which have no status lanes.
 */
export function boardColumnsChoice(
  allColumns: boolean,
  onChange: (allColumns: boolean) => void,
): BoardViewChoice {
  return boardViewChoice({
    label: "Columns",
    value: allColumns ? "all" : "focus",
    options: [
      { value: "focus", label: "Focus" },
      { value: "all", label: "All columns" },
    ],
    onChange: (value) => onChange(value === "all"),
  });
}

/** Everything about how a board is laid out, behind one named button on its toolbar. */
export function BoardViewMenu(props: { readonly choices: ReadonlyArray<BoardViewChoice> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="code-board__view-options">
      <OctantPopover
        className="code-board__view-popover"
        onOpenChange={setOpen}
        open={open}
        title="View"
        trigger={
          <>
            <SlidersHorizontal aria-hidden="true" size={16} />
            <span>View</span>
          </>
        }
        triggerClassName="code-board__view-toggle"
        triggerLabel="View"
        triggerVariant="secondary"
      >
        {props.choices.map((choice) => (
          <div className="code-board__view-row" key={choice.label}>
            <span className="code-board__view-label">{choice.label}</span>
            <OctantToggleGroup<string>
              aria-label={choice.label}
              onValueChange={([value]) => {
                if (value !== undefined) choice.onChange(value);
              }}
              value={[choice.value]}
            >
              {choice.options.map((option) => (
                <OctantToggleGroupItem key={option.value} value={option.value}>
                  {option.label}
                </OctantToggleGroupItem>
              ))}
            </OctantToggleGroup>
          </div>
        ))}
      </OctantPopover>
    </div>
  );
}

/** The page head's Refresh, from the board's own read. */
export function useBoardRefresh(
  board: ThreadBoardState<unknown>,
  onRefresh: () => void,
): SurfaceRefresh {
  return {
    label: "Refresh board",
    updatedAt: useAnsweredAt(board.status === "ready", [board]),
    busy: board.status === "loading" || board.status === "refreshing",
    failed: board.status === "error",
    onRefresh,
  };
}

/** Whether a board's filter bar is open, and what its toggle and first chip need. */
export interface BoardFiltersBarState {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  readonly id: string;
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
}

/** Opening the bar puts focus on its first status chip, where the popover put it on its panel. */
export function useBoardFiltersBar(
  firstRef: RefObject<HTMLInputElement | null>,
): BoardFiltersBarState {
  const [open, setOpen] = useState(false);
  const id = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) firstRef.current?.focus();
  }, [firstRef, open]);
  return { open, setOpen, id, toggleRef };
}

export function BoardFiltersToggle(props: {
  readonly bar: BoardFiltersBarState;
  readonly activeCount: number;
}) {
  return (
    <OctantButton
      aria-controls={props.bar.open ? props.bar.id : undefined}
      aria-expanded={props.bar.open}
      aria-label={props.activeCount === 0 ? "Filter" : `Filter, ${props.activeCount} active`}
      onClick={() => props.bar.setOpen(!props.bar.open)}
      ref={props.bar.toggleRef}
      type="button"
      variant="secondary"
    >
      <Filter aria-hidden="true" size={16} />
      <span>Filter</span>
    </OctantButton>
  );
}

/**
 * The filters as a bar under the toolbar that pushes the lanes down. As a
 * popover it opened over the first lanes and covered their cards. Escape
 * closes it and puts focus back on Filter.
 */
export function BoardFiltersBar(props: {
  readonly bar: BoardFiltersBarState;
  readonly children: ReactNode;
}) {
  if (!props.bar.open) return null;
  return (
    <div
      aria-label="Filter"
      className="code-board__filters-bar"
      id={props.bar.id}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        // A select's list is drawn outside the bar: its Escape closes the list only.
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        props.bar.setOpen(false);
        props.bar.toggleRef.current?.focus();
      }}
      role="group"
    >
      {props.children}
    </div>
  );
}

/**
 * The Status filter: a chip for each group, in the order the lanes stand. An old
 * Done mark has none, since nothing new gets one.
 */
export function BoardGroupFilter(props: {
  readonly groups: ReadonlySet<ThreadBoardGroup>;
  readonly onChange: (groups: ReadonlySet<ThreadBoardGroup>) => void;
  /** Opening the bar puts focus on the first chip. */
  readonly firstRef: Ref<HTMLInputElement>;
}) {
  const toggle = (group: ThreadBoardGroup, checked: boolean) => {
    const next = new Set(props.groups);
    if (checked) next.add(group);
    else next.delete(group);
    // Leaving every status out would ask for nothing, so it asks for all of them.
    props.onChange(next.size === 0 ? ALL_BOARD_GROUPS : next);
  };
  return (
    <fieldset className="code-board__status-filter">
      <legend>Status</legend>
      <div className="code-board__status-options">
        {THREAD_BOARD_OPEN_GROUP_ORDER.map((group, index) => (
          <label className="code-board__status-option" key={group}>
            <OctantCheckbox
              checked={props.groups.has(group)}
              ref={index === 0 ? props.firstRef : undefined}
              onChange={(event) => toggle(group, event.target.checked)}
            />
            <span className="code-board__status-face">
              <Check aria-hidden="true" className="code-board__status-check" size={12} />
              <StatusMark state={WORK_GROUP_PRESENTATION[group]} still />
              {WORK_GROUP_PRESENTATION[group].label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export const ALL_BOARD_GROUPS: ReadonlySet<ThreadBoardGroup> = new Set(
  THREAD_BOARD_OPEN_GROUP_ORDER,
);

export interface ThreadBoardCardPresentation {
  readonly layout: "list" | "card";
  readonly statusPresentation: "visible" | "screen-reader";
}

export function cardViewExtras<
  TCard extends {
    readonly projectId: unknown;
    readonly providerInstanceId: unknown;
  },
  TOpenTarget,
>(
  card: TCard,
  props: {
    readonly projectNames: ReadonlyMap<string, string>;
    readonly providerLabels?: ReadonlyMap<string, string>;
    readonly providerKinds?: ReadonlyMap<string, string>;
    readonly onOpenThread?: (target: TOpenTarget) => void;
    readonly onSelectPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  },
): {
  readonly projectName?: string;
  readonly providerLabel?: string;
  readonly providerKind?: string;
  readonly onOpen?: (target: TOpenTarget) => void;
  readonly onSelectPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
} {
  const projectName = props.projectNames.get(String(card.projectId));
  const providerLabel = props.providerLabels?.get(String(card.providerInstanceId));
  const providerKind = props.providerKinds?.get(String(card.providerInstanceId));
  return {
    ...(projectName === undefined ? {} : { projectName }),
    ...(providerLabel === undefined ? {} : { providerLabel }),
    ...(providerKind === undefined ? {} : { providerKind }),
    ...(props.onOpenThread === undefined ? {} : { onOpen: props.onOpenThread }),
    ...(props.onSelectPullRequest === undefined
      ? {}
      : { onSelectPullRequest: props.onSelectPullRequest }),
  };
}

function ColumnHeading(props: {
  readonly column: {
    readonly label: string;
    readonly group?: ThreadBoardGroup | undefined;
    readonly note?: string | undefined;
    readonly cards: ReadonlyArray<{ readonly executing?: boolean }>;
  };
}) {
  const { column } = props;
  return (
    <ThreadGroupHeading
      count={column.cards.length}
      group={column.group}
      label={column.label}
      note={column.note}
      running={column.cards.some((card) => card.executing === true)}
    />
  );
}

export interface ThreadBoardListViewProps<
  TCard extends { readonly threadId: unknown; readonly executing?: boolean },
  TColumn extends {
    readonly key: string;
    readonly label: string;
    readonly group?: ThreadBoardGroup | undefined;
    readonly note?: string | undefined;
    readonly cards: ReadonlyArray<TCard>;
  },
> {
  readonly columns: ReadonlyArray<TColumn>;
  readonly renderCard: (card: TCard, presentation: ThreadBoardCardPresentation) => ReactNode;
  /**
   * "card" stacks the lanes' own cards, as a narrow window does; rows of facts
   * otherwise, the List layout.
   */
  readonly cardLayout?: ThreadBoardCardPresentation["layout"];
  /**
   * False while the whole board is empty and says so once above the lanes; an
   * empty lane then draws no "No threads" of its own beside it.
   */
  readonly laneEmptyShown?: boolean;
}

export function ThreadBoardListView<
  TCard extends { readonly threadId: unknown; readonly executing?: boolean },
  TColumn extends {
    readonly key: string;
    readonly label: string;
    readonly group?: ThreadBoardGroup | undefined;
    readonly note?: string | undefined;
    readonly cards: ReadonlyArray<TCard>;
  },
>(props: ThreadBoardListViewProps<TCard, TColumn>) {
  const layout = props.cardLayout ?? "list";
  return (
    <div className="code-board__list">
      {props.columns.map((column) => (
        <section
          aria-label={`${column.label} (${column.cards.length})`}
          className="code-board__list-group"
          key={column.key}
        >
          <header className="board-col-head code-board__list-head">
            <ColumnHeading column={column} />
          </header>
          {column.cards.length === 0 ? (
            props.laneEmptyShown === false ? null : (
              <OctantEmpty layout="line" title="No threads" tone="lane" />
            )
          ) : (
            <ThreadBoardCardSlots
              cards={column.cards}
              className={layout === "card" ? "code-board__list-cards" : "issuelist"}
              renderCard={(card) =>
                props.renderCard(card, {
                  layout,
                  // As in a lane: under a status heading the card's own word
                  // only repeated it ("Finished" over a card saying Finished).
                  statusPresentation:
                    "kind" in column && column.kind === "status" ? "screen-reader" : "visible",
                })
              }
            />
          )}
        </section>
      ))}
    </div>
  );
}

export interface ThreadBoardColumnViewProps<
  TCard extends { readonly threadId: unknown; readonly executing?: boolean },
  TColumn extends {
    readonly key: string;
    readonly label: string;
    readonly group?: ThreadBoardGroup | undefined;
    readonly note?: string | undefined;
    readonly cards: ReadonlyArray<TCard>;
  },
> {
  readonly column: TColumn;
  readonly renderCard: (card: TCard, presentation: ThreadBoardCardPresentation) => ReactNode;
  /** As on the list view: false while the whole board is empty. */
  readonly laneEmptyShown?: boolean;
}

export function ThreadBoardColumnView<
  TCard extends { readonly threadId: unknown; readonly executing?: boolean },
  TColumn extends {
    readonly key: string;
    readonly label: string;
    readonly group?: ThreadBoardGroup | undefined;
    readonly note?: string | undefined;
    readonly cards: ReadonlyArray<TCard>;
  },
>(props: ThreadBoardColumnViewProps<TCard, TColumn>) {
  const { column } = props;
  // A Status column header already states the status visibly, so its cards only
  // need the status for assistive technology. Project columns carry no status of
  // their own, so their cards must show it as visible text — the colored dot
  // alone is not a status.
  const statusPresentation =
    "kind" in column && column.kind === "status" ? "screen-reader" : "visible";
  return (
    <section
      aria-label={`${column.label} (${column.cards.length})`}
      className="board-col"
      data-column-kind={"kind" in column ? column.kind : undefined}
      data-empty={column.cards.length === 0 ? "true" : "false"}
    >
      <header className="board-col-head">
        <ColumnHeading column={column} />
      </header>
      {column.cards.length === 0 ? (
        <div className="board-col-body">
          {props.laneEmptyShown === false ? null : (
            <OctantEmpty layout="line" title="No threads" tone="lane" />
          )}
        </div>
      ) : (
        <ThreadBoardCardSlots
          cards={column.cards}
          className="board-col-body"
          renderCard={(card) => props.renderCard(card, { layout: "card", statusPresentation })}
        />
      )}
    </section>
  );
}

export interface ThreadBoardBodyProps<
  TCard extends { readonly threadId: unknown; readonly executing?: boolean },
  TColumn extends {
    readonly key: string;
    readonly label: string;
    readonly group?: ThreadBoardGroup | undefined;
    readonly note?: string | undefined;
    readonly cards: ReadonlyArray<TCard>;
  },
  TView,
> {
  readonly board: ThreadBoardState<TView>;
  readonly cardsOf: (view: TView) => ReadonlyArray<TCard>;
  readonly groupCards: (cards: ReadonlyArray<TCard>) => ReadonlyArray<TColumn>;
  readonly copy: {
    readonly eyebrow: string;
    readonly emptyTitle: string;
    readonly emptyFilteredTitle: string;
    readonly emptyDetail: string;
  };
  readonly activeFilterSummary: string | undefined;
  readonly onStartThread?: (() => void) | undefined;
  readonly onClearFilters: () => void;
  /**
   * The groups the filters keep. A group they leave out has no lane, and is
   * not named among the empty ones: a lane saying "No threads" for a status
   * the person had just hidden read as if nothing were there.
   */
  readonly shownGroups: ReadonlySet<ThreadBoardGroup>;
  /**
   * How a board of status lanes treats an empty one: Focus leaves it out and
   * names it at the page's foot, All columns draws it. Absent for a board that
   * has no such lanes. A board keeps its mode when it narrows into a list.
   */
  readonly columnMode: "focus" | "all" | undefined;
  readonly isNarrow: boolean;
  /** What a narrow board stacks; see {@link ThreadBoardListViewProps}. */
  readonly narrowCardLayout?: ThreadBoardCardPresentation["layout"];
  readonly layout: "list" | "columns";
  readonly grouping: string;
  readonly renderCard: (card: TCard, presentation: ThreadBoardCardPresentation) => ReactNode;
  /** Cards the person settled on this board, which leave it even under the pointer. */
  readonly settledHere?: ReadonlySet<string>;
  /** The lanes Focus leaves out, for the line at the page's foot. */
  readonly onEmptyLanes: (labels: string) => void;
}

/** The lanes a board leaves out, named in one line at the page's foot. */
export function useEmptyLanesFoot(): {
  readonly foot: { readonly foot?: ReactNode };
  readonly onEmptyLanes: (labels: string) => void;
} {
  const [labels, onEmptyLanes] = useState("");
  return {
    foot:
      labels === ""
        ? {}
        : {
            foot: (
              <span className="board-empty-summary">
                <strong>Empty</strong> {labels}
              </span>
            ),
          },
    onEmptyLanes,
  };
}

export function ThreadBoardBody<
  TCard extends { readonly threadId: unknown; readonly executing?: boolean },
  TColumn extends {
    readonly key: string;
    readonly label: string;
    readonly group?: ThreadBoardGroup | undefined;
    readonly note?: string | undefined;
    readonly cards: ReadonlyArray<TCard>;
  },
  TView,
>(props: ThreadBoardBodyProps<TCard, TColumn, TView>) {
  const view = lastUsefulView(props.board);
  const cards = view === undefined ? [] : props.cardsOf(view);
  const columns = (view === undefined ? [] : props.groupCards(cards)).filter(
    (column) =>
      column.group === undefined || threadBoardFilterKeeps(props.shownGroups, column.group),
  );
  const held = useHeldBoardPlacement<TCard, TColumn>(columns, props.settledHere);
  const boardEmpty = held.columns.every((column) => column.cards.length === 0);
  const emptyLanes =
    props.columnMode === "focus" && !boardEmpty
      ? held.columns
          .filter((column) => column.cards.length === 0)
          .map((column) => column.label)
          .join(" · ")
      : "";
  const { onEmptyLanes } = props;
  // Before the paint, so the lanes never stand a moment without their line.
  useLayoutEffect(() => onEmptyLanes(emptyLanes), [emptyLanes, onEmptyLanes]);
  if (props.board.status === "loading") {
    return (
      <div className="code-board__body">
        <OctantEmpty eyebrow={props.copy.eyebrow} state="loading" title="Loading board" />
      </div>
    );
  }
  if (view === undefined) {
    return (
      <div className="code-board__body">
        <OctantEmpty
          eyebrow={props.copy.eyebrow}
          message={
            props.board.status === "error" ? props.board.message : "The board is unavailable"
          }
          role="alert"
          state="disconnected"
          title="The board is unavailable"
        />
      </div>
    );
  }
  const refreshNotice =
    props.board.status === "refreshing" ? (
      <p className="code-board__note" role="status">
        Refreshing local board state.
      </p>
    ) : props.board.status === "error" ? (
      <OctantAlert className="code-board__note" tone="warning">
        {props.board.message} Showing the last useful view.
      </OctantAlert>
    ) : null;
  // A lane with nothing in it takes a fifth of the board to say so. Focus
  // leaves it out at every width; All columns is the choice that draws it.
  const drawn =
    props.columnMode === "all"
      ? held.columns
      : held.columns.filter((column) => column.cards.length > 0);
  const filtered = props.activeFilterSummary !== undefined;
  const emptyProps = filtered
    ? {
        title: props.copy.emptyFilteredTitle,
        detail: props.activeFilterSummary,
        action: (
          <OctantButton onClick={props.onClearFilters} size="sm" type="button" variant="secondary">
            Clear filters
          </OctantButton>
        ),
      }
    : props.onStartThread === undefined
      ? { title: props.copy.emptyTitle, detail: props.copy.emptyDetail }
      : {
          title: props.copy.emptyTitle,
          detail: props.copy.emptyDetail,
          action: (
            <OctantButton onClick={props.onStartThread} type="button" variant="secondary">
              New thread
            </OctantButton>
          ),
        };
  return (
    <div
      className="code-board__body"
      data-grouping={props.grouping}
      data-layout={props.layout}
      {...held.pointerHandlers}
    >
      {refreshNotice}
      {/* A held placement can keep a card the host no longer lists, so the
          board is empty only when nothing is drawn, not when the read is. */}
      {!boardEmpty ? null : drawn.length > 0 ? (
        <OctantEmpty layout="line" {...emptyProps} />
      ) : (
        <div className="surface-page-empty">
          <OctantEmpty icon={<SquareKanban size={24} />} layout="line" {...emptyProps} />
        </div>
      )}
      {/* One empty state: with the board's own line above, a lane says
          nothing of its own (each lane repeated "No threads" under it). */}
      {props.isNarrow ? (
        <ThreadBoardListView
          columns={drawn}
          laneEmptyShown={!boardEmpty}
          renderCard={props.renderCard}
          {...(props.narrowCardLayout === undefined ? {} : { cardLayout: props.narrowCardLayout })}
        />
      ) : drawn.length === 0 ? null : (
        <div className="board" data-grouping={props.grouping}>
          {drawn.map((column) => (
            <ThreadBoardColumnView
              column={column}
              key={column.key}
              laneEmptyShown={!boardEmpty}
              renderCard={props.renderCard}
            />
          ))}
        </div>
      )}
    </div>
  );
}
