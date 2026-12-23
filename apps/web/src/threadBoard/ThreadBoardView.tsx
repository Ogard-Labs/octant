import "../styles/board.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ThreadBoardPullRequestIdentity } from "@octant/contracts";
import { ChevronDown, Filter, LayoutGrid, RefreshCw } from "../ui/icons";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { ThreadBoardStatusMark } from "./ThreadBoardCardParts";
import { lastUsefulView, type ThreadBoardState } from "./threadBoardState";
import { OctantAlert } from "../ui/base/OctantAlert";
import { useHeldBoardPlacement } from "./useHeldBoardPlacement";
import { ThreadBoardCardSlots } from "./ThreadBoardCardSlots";

export function BoardColumnMenu(props: {
  readonly allColumns: boolean;
  readonly onChange: (allColumns: boolean) => void;
}) {
  const label = props.allColumns ? "All columns" : "Focus";
  return (
    <OctantMenu
      align="end"
      items={[
        { label: "Focus", value: "focus" },
        { label: "All columns", value: "all" },
      ]}
      onValueChange={(value) => props.onChange(value === "all")}
      trigger={
        <>
          <LayoutGrid aria-hidden="true" size={16} />
          {label}
          <ChevronDown aria-hidden="true" size={16} />
        </>
      }
      triggerClassName={octantButtonClassName({ variant: "secondary" })}
      triggerLabel={`Board columns, ${label}`}
      value={props.allColumns ? "all" : "focus"}
    />
  );
}

/** Refresh, named in words beside the labelled View: alone as an icon it was the toolbar's one unnamed control. */
export function BoardRefresh(props: {
  readonly status: ThreadBoardState<unknown>["status"];
  readonly onRefresh: () => void;
}) {
  return (
    <OctantButton
      aria-label={props.status === "refreshing" ? "Refreshing board" : "Refresh board"}
      className="code-board__refresh"
      disabled={props.status === "loading" || props.status === "refreshing"}
      onClick={props.onRefresh}
      size="sm"
      type="button"
      variant="ghost"
    >
      <RefreshCw aria-hidden="true" size={16} />
      <span>Refresh</span>
    </OctantButton>
  );
}

/** Whether a board's Filters bar is open, and what its toggle and first chip need. */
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
      aria-label={props.activeCount === 0 ? "Filters" : `Filters, ${props.activeCount} active`}
      className="code-board__filters-toggle"
      onClick={() => props.bar.setOpen(!props.bar.open)}
      ref={props.bar.toggleRef}
      type="button"
      variant="ghost"
    >
      <Filter aria-hidden="true" size={16} />
      <span>Filters</span>
    </OctantButton>
  );
}

/**
 * The filters as a bar under the toolbar that pushes the lanes down. As a
 * popover it opened over the first lanes and covered their cards. Escape
 * closes it and puts focus back on Filters.
 */
export function BoardFiltersBar(props: {
  readonly bar: BoardFiltersBarState;
  readonly children: ReactNode;
}) {
  if (!props.bar.open) return null;
  return (
    <div
      aria-label="Filters"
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

export interface ThreadBoardListViewProps<
  TCard extends { readonly threadId: unknown; readonly executing?: boolean },
  TColumn extends {
    readonly key: string;
    readonly label: string;
    readonly status?: string | undefined;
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
    readonly status?: string | undefined;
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
          <header className="code-board__list-head">
            {column.status === undefined ? null : (
              <ThreadBoardStatusMark
                executing={column.cards.some((card) => card.executing === true)}
                status={column.status}
              />
            )}
            <h2 className="oct-section-label">{column.label}</h2>
            <span aria-hidden="true" className="count oct-meta">
              {column.cards.length}
            </span>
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
                  // only repeated it ("Waiting" over a card saying Waiting).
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
    readonly status?: string | undefined;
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
    readonly status?: string | undefined;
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
        {column.status === undefined ? null : (
          <ThreadBoardStatusMark
            executing={column.cards.some((card) => card.executing === true)}
            status={column.status}
          />
        )}
        <h2 className="oct-section-label">{column.label}</h2>
        <span aria-hidden="true" className="count oct-meta">
          {column.cards.length}
        </span>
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
    readonly status?: string | undefined;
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
  readonly showEmptyGroups: boolean;
  /**
   * The statuses the filters keep. A status they leave out has no lane, and is
   * not named among the empty ones: a lane saying "No threads" for a status
   * the person had just hidden read as if nothing were there.
   */
  readonly shownStatuses?: ReadonlySet<string>;
  /** Status boards keep their mode when they narrow into a grouped list. */
  readonly columnMode: "focus" | "all" | undefined;
  readonly isNarrow: boolean;
  /** What a narrow board stacks; see {@link ThreadBoardListViewProps}. */
  readonly narrowCardLayout?: ThreadBoardCardPresentation["layout"];
  readonly layout: "list" | "columns";
  readonly grouping: string;
  readonly renderCard: (card: TCard, presentation: ThreadBoardCardPresentation) => ReactNode;
}

export function ThreadBoardBody<
  TCard extends { readonly threadId: unknown; readonly executing?: boolean },
  TColumn extends {
    readonly key: string;
    readonly label: string;
    readonly status?: string | undefined;
    readonly cards: ReadonlyArray<TCard>;
  },
  TView,
>(props: ThreadBoardBodyProps<TCard, TColumn, TView>) {
  const view = lastUsefulView(props.board);
  const cards = view === undefined ? [] : props.cardsOf(view);
  const { shownStatuses } = props;
  const columns = (view === undefined ? [] : props.groupCards(cards)).filter(
    (column) =>
      shownStatuses === undefined ||
      column.status === undefined ||
      shownStatuses.has(column.status),
  );
  const visibleColumns =
    props.showEmptyGroups || cards.length === 0
      ? columns
      : columns.filter((column) => column.cards.length > 0);
  const held = useHeldBoardPlacement<TCard, TColumn>(visibleColumns);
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
  const boardEmpty = held.columns.every((column) => column.cards.length === 0);
  const emptyLabels =
    props.columnMode === "focus" && !boardEmpty
      ? held.columns.filter((column) => column.cards.length === 0).map((column) => column.label)
      : [];
  const filtered = props.activeFilterSummary !== undefined;
  const emptyProps = filtered
    ? {
        title: props.copy.emptyFilteredTitle,
        detail: props.activeFilterSummary,
        action: (
          <OctantButton onClick={props.onClearFilters} size="sm" type="button" variant="outline">
            Clear filters
          </OctantButton>
        ),
      }
    : props.onStartThread === undefined
      ? { title: props.copy.emptyTitle, detail: props.copy.emptyDetail }
      : {
          title: props.copy.emptyTitle,
          action: (
            <OctantButton onClick={props.onStartThread} type="button" variant="outline">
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
      {boardEmpty ? <OctantEmpty layout="line" {...emptyProps} /> : null}
      {/* One empty state: with the board's own line above, a lane says
          nothing of its own (each lane repeated "No threads" under it). */}
      {props.isNarrow ? (
        <ThreadBoardListView
          columns={
            emptyLabels.length > 0
              ? held.columns.filter((column) => column.cards.length > 0)
              : held.columns
          }
          laneEmptyShown={!boardEmpty}
          renderCard={props.renderCard}
          {...(props.narrowCardLayout === undefined ? {} : { cardLayout: props.narrowCardLayout })}
        />
      ) : (
        <div className="board" data-grouping={props.grouping} data-columns={props.columnMode}>
          {held.columns.map((column) => (
            <ThreadBoardColumnView
              column={column}
              key={column.key}
              laneEmptyShown={!boardEmpty}
              renderCard={props.renderCard}
            />
          ))}
        </div>
      )}
      {emptyLabels.length === 0 ? null : (
        <p className="board-empty-summary oct-meta">
          <strong>Empty</strong> {emptyLabels.join(" · ")}
        </p>
      )}
    </div>
  );
}
