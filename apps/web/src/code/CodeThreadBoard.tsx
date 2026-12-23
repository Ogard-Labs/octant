import { BoardBranchPreview, type PreviewBranches } from "./BoardBranchPreview";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import type {
  CodeBoardCard,
  CodeBoardQuery,
  CodeBoardView,
  CodeThreadMetadataRecoveryReason,
  CodeUnconfirmedStepOutcome,
  ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import type { CodeRuntimeWorkId, CodeThreadId } from "@octant/contracts/code";
import type { ProjectId } from "@octant/contracts/projects";
import {
  THREAD_BOARD_GROUP_ORDER,
  type ThreadBoardGroup,
} from "@octant/domain/thread-board-policy";
import {
  SlidersHorizontal,
  GitBranch,
  GitPullRequest,
  Network,
  Search,
  ShieldAlert,
} from "../ui/icons";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ThreadBoardCardEyebrow,
  ThreadBoardCardFinishedMark,
  ThreadBoardCardLive,
  ThreadBoardCardMeta,
  ThreadBoardDiff,
  type ThreadBoardCardMetaProps,
} from "../threadBoard/ThreadBoardCardParts";
import { ThreadBoardCardRequest } from "../threadBoard/ThreadBoardCardRequest";
import { MarkDoneButton, MarkDoneMenu, type MarkThreadDone } from "../threadBoard/MarkDone";
import {
  THREAD_DELIVERY_WORDS,
  groupThreadBoardCards,
  needsYouColumnOldestFirst,
  threadBoardCardGroup,
  threadBoardGroupLabel,
  threadBoardGroupNames,
  threadBoardQueryStatuses,
  threadBoardReasonBesideGroup,
  threadBoardStatusReasonLabel,
  type ThreadBoardColumn,
  type ThreadBoardGrouping,
  type ThreadBoardProjectRef,
} from "../threadBoard/threadBoardGrouping";
import {
  boardListsEntry,
  readThreadBoard,
  type BoardEntry,
  type BoardRead,
} from "../threadBoard/readThreadBoard";
import { WorkBoardCardView, type WorkThreadBoardProps } from "../work/WorkThreadBoard";
import {
  ALL_BOARD_GROUPS,
  BoardColumnMenu,
  BoardFiltersBar,
  BoardFiltersToggle,
  BoardGroupFilter,
  useBoardFiltersBar,
  useBoardRefresh,
  cardViewExtras,
  ThreadBoardBody,
} from "../threadBoard/ThreadBoardView";
import {
  useBoardPendingRequests,
  type BoardCardRequest,
  type BoardPendingRequestSource,
} from "../threadBoard/useBoardPendingRequests";
import {
  activityLabel,
  defaultBoardStorage,
  firstOrEmpty,
  lastUsefulView,
  readStoredValue,
  type ActiveFilterLabel,
  type BoardStorage,
  type CardFact,
  type ThreadBoardState,
  writeStoredValue,
} from "../threadBoard/threadBoardState";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import type { CodeBoardCoordinators } from "./codeBoardCoordinators";
import { ThreadBoardPullRequestSummaries } from "../threadBoard/ThreadBoardPullRequestSummaries";
import { WorkerMark } from "../projects/coordinatorMarks";
import { ProjectMark } from "../projects/ProjectMark";
import { ListedThreadActivityContext, useThreadAgeAt } from "../projects/threadRowShortAge";

const GROUPING_STORAGE_KEY = "octant.code.board.grouping";
const LAYOUT_STORAGE_KEY = "octant.code.board.layout";

type CodeBoardLayout = "board" | "list";

export interface CodeThreadOpenTarget {
  readonly threadId: CodeThreadId;
  readonly projectId: ProjectId;
}

export interface CodeThreadBoardProps {
  readonly previewBranches?: PreviewBranches | undefined;
  readonly loadBoard: (query: CodeBoardQuery) => Promise<CodeBoardView>;
  /** A second host projection only while its existing threads are enabled. */
  readonly work?: Pick<WorkThreadBoardProps, "loadBoard" | "onOpenThread" | "unreadThreadIds">;
  /** Projects in the user's configured order (for grouping and filters). */
  readonly projects: readonly ThreadBoardProjectRef[];
  readonly onStartThread?: (() => void) | undefined;
  readonly onOpenThread?: (target: CodeThreadOpenTarget) => void;
  /** Mark done on a finished card, Code's or Work's; absent where the window cannot send it. */
  readonly onMarkDone?: MarkThreadDone | undefined;
  readonly onSelectPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  readonly initialGrouping?: ThreadBoardGrouping;
  /** Injectable for tests; defaults to `window.localStorage` when available. */
  readonly storage?: Pick<Storage, "getItem" | "setItem">;
  /** Client unread overlay; server cards never carry unread. */
  readonly unreadThreadIds?: ReadonlySet<string>;
  /** Display names for provider instances, keyed by instance id. */
  readonly providerLabels?: ReadonlyMap<string, string>;
  /** Driver kinds for provider instances, keyed by instance id; picks the provider mark. */
  readonly providerKinds?: ReadonlyMap<string, string>;
  /** Narrow view is a grouped list; wide view is compact columns. */
  readonly isNarrow?: boolean;
  /** Lets a waiting card answer its thread's question; without it cards look as they always did. */
  readonly pendingRequests?: BoardPendingRequestSource;
  /**
   * The window's coordinators: names a worker's coordinator on its card and
   * offers the Coordinator filter. Absent leaves every card as the host sent it.
   */
  readonly coordinators?: CodeBoardCoordinators;
  /**
   * Records the person's word on a pull request update or merge a restart
   * left unconfirmed. Absent: the card names the step but offers no action.
   */
  readonly resolveUnconfirmedStep?: (
    card: CodeBoardCard,
    workId: CodeRuntimeWorkId,
    outcome: CodeUnconfirmedStepOutcome,
  ) => Promise<UnconfirmedStepResolution>;
}

export type UnconfirmedStepResolution =
  | { readonly status: "resolved" }
  | { readonly status: "refused"; readonly message: string };

interface FilterState {
  readonly text: string;
  readonly groups: ReadonlySet<ThreadBoardGroup>;
  readonly projectIds: ReadonlySet<string>;
  readonly followUp: "any" | "only" | "excluded";
  readonly pendingRequest: "any" | "only" | "excluded";
  readonly pullRequest: "any" | "linked" | "none" | "open" | "merged" | "closed";
  readonly checks: "any" | "unknown" | "pending" | "passing" | "failing";
  /** One coordinator's workers only; empty for every thread. */
  readonly coordinatorThreadId: string;
}

const DEFAULT_FILTERS: FilterState = {
  text: "",
  groups: ALL_BOARD_GROUPS,
  projectIds: new Set<string>(),
  followUp: "any",
  pendingRequest: "any",
  pullRequest: "any",
  checks: "any",
  coordinatorThreadId: "",
};

export function CodeThreadBoard(props: CodeThreadBoardProps) {
  const listedAt = useContext(ListedThreadActivityContext);
  const storage: BoardStorage | undefined = props.storage ?? defaultBoardStorage();
  const resolveUnconfirmedStep = props.resolveUnconfirmedStep;
  const [grouping, setGrouping] = useState<ThreadBoardGrouping>(
    () =>
      props.initialGrouping ??
      readStoredValue(storage, GROUPING_STORAGE_KEY, (value) =>
        value === "status" || value === "project" ? value : undefined,
      ) ??
      "status",
  );
  const [pickedFilters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  // The Coordinator filter offers only coordinators whose workers the board
  // lists (the Show workers setting), and a pick that stops being offered
  // stops filtering.
  const titleByCoordinator = props.coordinators?.titleByCoordinator;
  const workersOnBoard = props.coordinators?.workersOnBoard;
  const projectByCoordinator = props.coordinators?.projectByCoordinator;
  const filterableCoordinators = useMemo(() => {
    if (titleByCoordinator === undefined) return EMPTY_COORDINATOR_TITLES;
    if (workersOnBoard === undefined) return titleByCoordinator;
    return new Map(
      [...titleByCoordinator].filter(([id]) => {
        const projectId = projectByCoordinator?.get(id);
        return projectId !== undefined && workersOnBoard(projectId);
      }),
    );
  }, [titleByCoordinator, workersOnBoard, projectByCoordinator]);
  const filters = useMemo<FilterState>(
    () =>
      pickedFilters.coordinatorThreadId === "" ||
      filterableCoordinators.has(pickedFilters.coordinatorThreadId)
        ? pickedFilters
        : { ...pickedFilters, coordinatorThreadId: "" },
    [pickedFilters, filterableCoordinators],
  );
  const [viewOpen, setViewOpen] = useState(false);
  const [allColumns, setAllColumns] = useState(false);
  const [layout, setLayout] = useState<CodeBoardLayout>(
    () =>
      readStoredValue(storage, LAYOUT_STORAGE_KEY, (value) =>
        value === "board" || value === "list" ? value : undefined,
      ) ?? "board",
  );
  const [board, setBoard] = useState<ThreadBoardState<BoardRead>>({ status: "loading" });
  const [refreshNonce, setRefreshNonce] = useState(0);
  const refresh = useBoardRefresh(board, () => setRefreshNonce((nonce) => nonce + 1));

  const debouncedText = useDebouncedValue(filters.text, 200);
  const query = useMemo(
    () => buildQuery({ ...filters, text: debouncedText }),
    [filters, debouncedText],
  );
  const combined = props.work !== undefined;
  const queryKey = JSON.stringify([query, filters.pendingRequest, combined]);
  const pending = useBoardPendingRequests(
    props.pendingRequests,
    combined ? "combined" : "code",
    () => setRefreshNonce((nonce) => nonce + 1),
  );

  // The shell re-renders while threads stream, and its `loadBoard` is an inline
  // arrow, so the prop's identity changes on every one of those renders. Keying
  // the query on that identity dropped the board back to "Loading" each time and
  // it never settled. The callback is held here instead: a fresh function is not
  // a new question about the board.
  const searchRef = useRef<HTMLInputElement>(null);
  const firstStatusRef = useRef<HTMLInputElement>(null);
  const filtersBar = useBoardFiltersBar(firstStatusRef);
  const loadBoardRef = useRef(props.loadBoard);
  const loadWorkRef = useRef(props.work?.loadBoard);
  useEffect(() => {
    loadBoardRef.current = props.loadBoard;
    loadWorkRef.current = props.work?.loadBoard;
  });

  useEffect(() => {
    let active = true;
    setBoard((previous) => {
      const view = lastUsefulView(previous);
      return view === undefined ? { status: "loading" } : { status: "refreshing", view };
    });
    readThreadBoard(query, loadBoardRef.current, loadWorkRef.current, filters.pendingRequest).then(
      (view) => {
        if (active) setBoard({ status: "ready", view });
      },
      (error: unknown) => {
        if (!active) return;
        const message = error instanceof Error ? error.message : "The thread board is unavailable.";
        setBoard((previous) => {
          const view = lastUsefulView(previous);
          return view === undefined
            ? { status: "error", message }
            : { status: "error", message, view };
        });
      },
    );
    return () => {
      active = false;
    };
    // queryKey captures every filter that affects the server result (`query` is
    // recomputed from the same filters, so it moves only when queryKey does).
    // refreshNonce re-queries the same local authoritative state. Grouping is
    // deliberately excluded: switching grouping is a pure client projection.
  }, [queryKey, refreshNonce]);

  function changeGrouping(next: ThreadBoardGrouping) {
    setGrouping(next);
    writeStoredValue(storage, GROUPING_STORAGE_KEY, next);
  }

  const projectNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const project of props.projects) map.set(String(project.id), project.name);
    return map;
  }, [props.projects]);

  const coordinatorTitles = props.coordinators?.titleByCoordinator ?? EMPTY_COORDINATOR_TITLES;
  const boardView = lastUsefulView(board);
  const partial = boardView?.partial === true;
  const cardSources = {
    projectNames,
    ...(props.providerLabels === undefined ? {} : { providerLabels: props.providerLabels }),
    ...(props.providerKinds === undefined ? {} : { providerKinds: props.providerKinds }),
    ...(props.onSelectPullRequest === undefined
      ? {}
      : { onSelectPullRequest: props.onSelectPullRequest }),
  };
  const canSizeColumns = grouping === "status" && layout === "board";
  const activeFilters = activeFilterLabels(filters, projectNames, coordinatorTitles);
  const activeAdvancedFilterCount = activeFilters.filter(
    (filter) => filter.kind !== "search",
  ).length;

  const visibleCards = (view: BoardRead) =>
    view.cards.filter((entry) => {
      const { card } = entry;
      if (!boardListsEntry(entry, { work: combined, coordinators: props.coordinators })) {
        return false;
      }
      // One status holds several groups, so the host's answer can bring more
      // than the chips ask for.
      if (!filters.groups.has(threadBoardCardGroup(entry))) return false;
      if ("binding" in card || filters.pendingRequest === "any") return true;
      const waiting =
        pending.forCard(entry) !== undefined || threadBoardCardGroup(entry) === "needs-you";
      return waiting === (filters.pendingRequest === "only");
    });
  const markDone = (mode: "code" | "work", threadId: string) => {
    const send = props.onMarkDone;
    if (send === undefined) return undefined;
    const read = () => setRefreshNonce((nonce) => nonce + 1);
    return async () => {
      if (await send({ mode, threadId }, read)) read();
    };
  };
  return (
    <Surface
      ariaLabel="Thread board"
      className="code-board"
      measure="wide"
      header={
        <SurfaceHeader
          title="Board"
          actions={
            canSizeColumns ? (
              <BoardColumnMenu allColumns={allColumns} onChange={setAllColumns} />
            ) : null
          }
          refresh={refresh}
        />
      }
    >
      <div aria-label="Board controls" className="surface-toolbar" role="group">
        <label className="surface-toolbar__search code-board__search">
          <span className="sr-only">Search threads</span>
          <Search aria-hidden="true" size={16} />
          <OctantInput
            onChange={(event) => setFilters((prev) => ({ ...prev, text: event.target.value }))}
            placeholder="Search threads"
            ref={searchRef}
            type="search"
            value={filters.text}
          />
        </label>

        <div className="code-board__filters">
          <BoardFiltersToggle activeCount={activeAdvancedFilterCount} bar={filtersBar} />
        </div>

        {boardView && props.previewBranches && (
          <BoardBranchPreview
            entries={visibleCards(boardView)}
            ready={board.status === "ready"}
            preview={props.previewBranches}
            projectNames={projectNames}
            onOpenThread={props.onOpenThread}
          />
        )}
        <div className="code-board__view-options">
          <OctantPopover
            className="code-board__view-popover"
            onOpenChange={setViewOpen}
            open={viewOpen}
            title="View"
            trigger={
              <>
                <SlidersHorizontal aria-hidden="true" size={16} />
                <span>View</span>
              </>
            }
            triggerClassName="code-board__view-toggle"
            triggerLabel="View"
            triggerVariant="ghost"
          >
            <div className="code-board__view-row">
              <span className="code-board__view-label">Layout</span>
              <OctantToggleGroup<CodeBoardLayout>
                aria-label="Layout"
                className="code-board__layout"
                onValueChange={(value) => {
                  const selected = value[0];
                  if (selected !== "board" && selected !== "list") return;
                  setLayout(selected);
                  writeStoredValue(storage, LAYOUT_STORAGE_KEY, selected);
                }}
                value={[layout]}
              >
                <OctantToggleGroupItem value="board">Board</OctantToggleGroupItem>
                <OctantToggleGroupItem value="list">List</OctantToggleGroupItem>
              </OctantToggleGroup>
            </div>
            <div className="code-board__view-row">
              <span className="code-board__view-label">Group by</span>
              <OctantToggleGroup<ThreadBoardGrouping>
                aria-label="Group by"
                className="code-board__grouping"
                onValueChange={(value) => {
                  const selected = value[0];
                  if (selected === "status" || selected === "project") changeGrouping(selected);
                }}
                value={[grouping]}
              >
                <OctantToggleGroupItem value="status">Status</OctantToggleGroupItem>
                <OctantToggleGroupItem value="project">Project</OctantToggleGroupItem>
              </OctantToggleGroup>
            </div>
          </OctantPopover>
        </div>
      </div>

      <BoardFiltersBar bar={filtersBar}>
        <BoardGroupFilter
          firstRef={firstStatusRef}
          groups={filters.groups}
          onChange={(groups) => setFilters((prev) => ({ ...prev, groups }))}
        />

        <div className="code-board__filter-fields">
          {props.projects.length === 0 ? null : (
            <label>
              <span>Project</span>
              <OctantSelectField
                onValueChange={(value) =>
                  setFilters((prev) => ({
                    ...prev,
                    projectIds: value === "" ? new Set<string>() : new Set<string>([value]),
                  }))
                }
                options={[
                  { id: "", label: "All Projects" },
                  ...props.projects.map((project) => ({
                    id: String(project.id),
                    label: project.name,
                  })),
                ]}
                value={firstOrEmpty(filters.projectIds)}
              />
            </label>
          )}

          <label>
            <span>Pull request</span>
            <OctantSelectField
              onValueChange={(value) =>
                setFilters((prev) => ({
                  ...prev,
                  pullRequest: value as FilterState["pullRequest"],
                }))
              }
              options={[
                { id: "any", label: "Any" },
                { id: "linked", label: "Linked" },
                { id: "none", label: "No PR" },
                { id: "open", label: "Open" },
                { id: "merged", label: "Merged" },
                { id: "closed", label: "Closed" },
              ]}
              value={filters.pullRequest}
            />
          </label>

          <label>
            <span>Checks</span>
            <OctantSelectField
              onValueChange={(value) =>
                setFilters((prev) => ({
                  ...prev,
                  checks: value as FilterState["checks"],
                }))
              }
              options={[
                { id: "any", label: "Any" },
                { id: "passing", label: "Passing" },
                { id: "failing", label: "Failing" },
                { id: "pending", label: "Pending" },
                { id: "unknown", label: "Unknown" },
              ]}
              value={filters.checks}
            />
          </label>

          {filterableCoordinators.size === 0 ? null : (
            <label>
              <span>Coordinator</span>
              <OctantSelectField
                onValueChange={(value) =>
                  setFilters((prev) => ({ ...prev, coordinatorThreadId: value }))
                }
                options={[
                  { id: "", label: "Any" },
                  ...[...filterableCoordinators].map(([id, title]) => ({ id, label: title })),
                ]}
                value={
                  filterableCoordinators.has(filters.coordinatorThreadId)
                    ? filters.coordinatorThreadId
                    : ""
                }
              />
            </label>
          )}

          <label>
            <span>Pending request</span>
            <OctantSelectField
              onValueChange={(value) =>
                setFilters((prev) => ({
                  ...prev,
                  pendingRequest: value as FilterState["pendingRequest"],
                }))
              }
              options={[
                { id: "any", label: "Any" },
                { id: "only", label: "Only pending" },
                { id: "excluded", label: "Exclude pending" },
              ]}
              value={filters.pendingRequest}
            />
          </label>

          <label>
            <span>Follow-up</span>
            <OctantSelectField
              onValueChange={(value) =>
                setFilters((prev) => ({
                  ...prev,
                  followUp: value as FilterState["followUp"],
                }))
              }
              options={[
                { id: "any", label: "Any" },
                { id: "only", label: "Only follow-up" },
                { id: "excluded", label: "Exclude follow-up" },
              ]}
              value={filters.followUp}
            />
          </label>
        </div>

        <div className="code-board__filters-footer">
          <OctantButton
            className="code-board__reset-filters"
            disabled={activeAdvancedFilterCount === 0 && filters.text.trim() === ""}
            onClick={() => {
              setFilters(DEFAULT_FILTERS);
              firstStatusRef.current?.focus();
            }}
            type="button"
            variant="ghost"
          >
            Reset filters
          </OctantButton>
        </div>
      </BoardFiltersBar>

      {activeFilters.length === 0 ? null : (
        <div aria-label="Active filters" className="code-board__active-filters" role="status">
          {activeFilters.map((filter) => (
            <span
              className={filter.verbatim ? "tag tag-value" : "tag"}
              key={`${filter.kind}:${filter.label}`}
            >
              {filter.label}
            </span>
          ))}
        </div>
      )}

      {partial ? (
        <OctantAlert className="code-board__note" tone="warning">
          Some threads could not be loaded. Refresh the board to try again.
        </OctantAlert>
      ) : null}
      <ThreadBoardBody<BoardEntry, ThreadBoardColumn<BoardEntry>, BoardRead>
        activeFilterSummary={activeFilters.length === 0 ? undefined : activeFilterSummary(filters)}
        // Clearing search leaves the filtered result on screen until the next read.
        onStartThread={
          board.status === "ready" && !board.view.partial && board.view.query.text === undefined
            ? props.onStartThread
            : undefined
        }
        board={board}
        cardsOf={visibleCards}
        copy={{
          eyebrow: "Thread board",
          emptyTitle: partial ? "No threads to show" : "No threads yet",
          emptyFilteredTitle: "No threads match these filters",
          emptyDetail: partial
            ? "Some results are unavailable."
            : "Create a thread to see it here.",
        }}
        groupCards={(cards) =>
          needsYouColumnOldestFirst(
            groupThreadBoardCards(cards, grouping, { projects: props.projects, listedAt }),
            pending.oldestRequestedAt,
          )
        }
        grouping={grouping}
        isNarrow={props.isNarrow === true || layout === "list"}
        layout={props.isNarrow === true || layout === "list" ? "list" : "columns"}
        narrowCardLayout={layout === "list" ? "list" : "card"}
        onClearFilters={() => {
          setFilters(DEFAULT_FILTERS);
          searchRef.current?.focus();
        }}
        renderCard={(entry, presentation) => {
          const { card } = entry;
          const common = {
            layout: presentation.layout,
            statusPresentation: presentation.statusPresentation,
            request: pending.forCard(entry),
            onMarkDone: markDone("binding" in card ? "work" : "code", String(card.threadId)),
          };
          if ("binding" in card) {
            return (
              <WorkBoardCardView
                card={card}
                {...common}
                unread={props.work?.unreadThreadIds?.has(String(card.threadId)) === true}
                {...cardViewExtras(card, {
                  ...cardSources,
                  ...(props.work?.onOpenThread === undefined
                    ? {}
                    : { onOpenThread: props.work.onOpenThread }),
                })}
              />
            );
          }
          return (
            <CodeBoardCardView
              card={card}
              {...common}
              unread={props.unreadThreadIds?.has(String(card.threadId)) === true}
              {...(resolveUnconfirmedStep === undefined
                ? {}
                : {
                    onResolveStep: async (
                      workId: CodeRuntimeWorkId,
                      outcome: CodeUnconfirmedStepOutcome,
                    ) => {
                      const resolution = await resolveUnconfirmedStep(card, workId, outcome);
                      // The board re-reads the host: the card leaves Waiting only
                      // once the host's own record says the step is settled.
                      if (resolution.status === "resolved") setRefreshNonce((nonce) => nonce + 1);
                      return resolution;
                    },
                  })}
              {...coordinatorOfCard(coordinatorTitles, card)}
              {...cardViewExtras(card, {
                ...cardSources,
                ...(props.onOpenThread === undefined ? {} : { onOpenThread: props.onOpenThread }),
              })}
            />
          );
        }}
        columnMode={canSizeColumns ? (allColumns ? "all" : "focus") : undefined}
        shownGroups={filters.groups}
      />
    </Surface>
  );
}

/**
 * The small mark on the card of a thread that read outside content. It is
 * information only, never a prompt; a thread where Octant Shield's Watcher
 * found injection-shaped content takes the warning role.
 */
function OutsideContentCardMark(props: { readonly found: boolean }) {
  const label = props.found
    ? "Octant Shield flagged outside content this thread read"
    : "This thread read outside content";
  return (
    <span
      aria-label={label}
      className="board-card-outside"
      data-found={props.found ? "true" : "false"}
      role="img"
      title={label}
    >
      <ShieldAlert aria-hidden="true" size={16} />
    </span>
  );
}

const EMPTY_COORDINATOR_TITLES: ReadonlyMap<string, string> = new Map();

/**
 * Mark resolved, for a pull request update or merge a restart left
 * unconfirmed. Octant cannot check these on GitHub, so the person checks and
 * says what happened, or clears the wait without saying.
 */
function UnconfirmedStepResolve(props: {
  readonly action: "update" | "merge";
  readonly onResolve: (outcome: CodeUnconfirmedStepOutcome) => Promise<UnconfirmedStepResolution>;
}) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const step = props.action === "merge" ? "merge" : "pull request update";
  const choose = (outcome: CodeUnconfirmedStepOutcome) => {
    setSending(true);
    setRefusal(undefined);
    props.onResolve(outcome).then(
      (resolution) => {
        setSending(false);
        if (resolution.status === "refused") setRefusal(resolution.message);
        else setOpen(false);
      },
      () => {
        setSending(false);
        setRefusal("Octant could not record this. Try again.");
      },
    );
  };
  return (
    <div className="board-card-resolve">
      <OctantPopover
        onOpenChange={setOpen}
        open={open}
        title={`Did the ${step} go through?`}
        trigger={<span>Mark resolved</span>}
        triggerLabel={`Mark the unconfirmed ${step} resolved`}
        triggerVariant="ghost"
      >
        <p>Check the pull request on GitHub, then say what you found.</p>
        <OctantButton disabled={sending} onClick={() => choose("happened")} size="sm" type="button">
          It went through
        </OctantButton>
        <OctantButton
          disabled={sending}
          onClick={() => choose("did-not-happen")}
          size="sm"
          type="button"
          variant="ghost"
        >
          It did not go through
        </OctantButton>
        <OctantButton
          disabled={sending}
          onClick={() => choose("unknown")}
          size="sm"
          type="button"
          variant="ghost"
        >
          Just stop waiting
        </OctantButton>
        {refusal === undefined ? null : <OctantAlert tone="warning">{refusal}</OctantAlert>}
      </OctantPopover>
    </div>
  );
}

function coordinatorOfCard(
  titles: ReadonlyMap<string, string>,
  card: CodeBoardCard,
): { readonly coordinatorTitle?: string } {
  const coordinatorTitle =
    card.coordinatorThreadId === undefined
      ? undefined
      : titles.get(String(card.coordinatorThreadId));
  return coordinatorTitle === undefined ? {} : { coordinatorTitle };
}

function CodeBoardCardView(props: {
  readonly card: CodeBoardCard;
  /** A worker's card names the coordinator that started it. */
  readonly coordinatorTitle?: string;
  readonly layout: "card" | "list";
  readonly statusPresentation: "visible" | "screen-reader";
  readonly unread: boolean;
  /** The question or approval this waiting card can answer in place. */
  readonly request?: BoardCardRequest | undefined;
  /** Offered while the thread is finished and not marked done. */
  readonly onMarkDone?: (() => Promise<unknown>) | undefined;
  readonly projectName?: string;
  readonly providerLabel?: string;
  readonly providerKind?: string;
  readonly onOpen?: (target: CodeThreadOpenTarget) => void;
  readonly onSelectPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  readonly onResolveStep?: (
    workId: CodeRuntimeWorkId,
    outcome: CodeUnconfirmedStepOutcome,
  ) => Promise<UnconfirmedStepResolution>;
}) {
  const { card } = props;
  // The thread's own last move, as its sidebar row ages it.
  const at = useThreadAgeAt(String(card.threadId), card.lastMeaningfulActivityAt);
  const resolveStep = props.onResolveStep;
  const group = threadBoardCardGroup(card);
  // The question itself says what the thread waits for.
  const reason =
    props.request !== undefined && group === "needs-you" ? undefined : cardReason(card);
  const onMarkDone = group === "finished" ? props.onMarkDone : undefined;
  const className = props.layout === "list" ? "issuerow" : "board-card";
  const onOpenThread = () => props.onOpen?.({ threadId: card.threadId, projectId: card.projectId });
  const face = (
    <article
      className={className}
      data-follow-up={card.followUp ? "true" : "false"}
      data-group={group}
    >
      {props.layout === "card" ? (
        <ThreadBoardCardEyebrow
          activity={at ?? null}
          projectId={String(card.projectId)}
          projectName={props.projectName}
        />
      ) : null}
      <span className={props.layout === "list" ? "issuerow-main" : "board-card-top"}>
        {props.unread ? <span className="sr-only">Unread</span> : null}
        {props.coordinatorTitle === undefined ? null : (
          <span className="code-board__worker-mark">
            <WorkerMark coordinatorName={props.coordinatorTitle} />
          </span>
        )}
        <OctantButton
          className="code-board__card-open"
          onClick={() =>
            props.onOpen?.({
              threadId: card.threadId,
              projectId: card.projectId,
            })
          }
          type="button"
          variant="bare"
        >
          {/* the recipe clamps the title to two lines; the attribute keeps
              the full title reachable on hover */}
          <span
            className={props.layout === "list" ? "issuerow-title" : "board-card-title"}
            title={card.title}
          >
            {card.title}
          </span>
        </OctantButton>
        {card.outsideContent === undefined ? null : (
          <OutsideContentCardMark found={card.outsideContent === "flagged"} />
        )}
        {/*
         * The status is always text: a compact chip where the column does not
         * state it, and screen-reader-only where the Status column header
         * already does. The column head's dot is the only decorative dot.
         */}
        <span className={props.statusPresentation === "visible" ? "badge" : "sr-only"}>
          {threadBoardGroupLabel(group)}
        </span>
      </span>
      {/* An executing thread says what it is doing under its title, unless it
          is parked on a question: then the question is the card's news and a
          turning "Working…" would contradict it. */}
      {props.layout === "card" && card.executing && props.request === undefined ? (
        <ThreadBoardCardLive summary={card.childAgents.latestSummary} />
      ) : null}
      {/* A card says what the thread is waiting on or doing now. The footer
          names who runs it, its branch and diff. The
          checkout, plan, and review facts live in the list view and on the
          thread. Stacked on the card they made every thread a wall of
          metadata with the same weight as its title. */}
      <span className={props.layout === "list" ? "issuerow-meta" : "board-card-facts"}>
        {(props.layout === "list"
          ? cardFacts(card, props.projectName, props.providerLabel, at)
          : cardSummary(card, reason)
        ).map((fact) => (
          <span className={fact.className ?? "fact"} key={fact.key} title={fact.title ?? fact.text}>
            {fact.icon}
            {/* The fact is a flex row, and an ellipsis never applies to a flex
                container's bare text: the reason was cut mid-letter instead
                ("…stale or ambiguou"). The text truncates in a box of its own. */}
            <span className="fact__text">{fact.content ?? fact.text}</span>
          </span>
        ))}
      </span>
      {props.coordinatorTitle === undefined ? null : (
        <span
          className="board-card-coordinator fact"
          title={`Coordinator: ${props.coordinatorTitle}`}
        >
          <Network aria-hidden="true" size={12} />
          <span className="fact__text">
            <span className="sr-only">Coordinator: </span>
            {props.coordinatorTitle}
          </span>
        </span>
      )}
      {props.request === undefined ? null : (
        <ThreadBoardCardRequest onOpenThread={onOpenThread} request={props.request} />
      )}
      {resolveStep === undefined
        ? null
        : (card.unconfirmedPullRequestSteps ?? []).map((step) => (
            <UnconfirmedStepResolve
              action={step.action}
              key={String(step.workId)}
              onResolve={(outcome) => resolveStep(step.workId, outcome)}
            />
          ))}
      <ThreadBoardCardFinishedMark mark={card.finishedReceipt} />
      <ThreadBoardPullRequestSummaries
        {...(props.onSelectPullRequest === undefined
          ? {}
          : { onSelect: props.onSelectPullRequest })}
        summaries={card.pullRequestSummaries}
      />
      {props.layout === "card" ? (
        <ThreadBoardCardMeta {...cardMeta(card, props.providerLabel, props.providerKind)} />
      ) : null}
      {props.layout === "list" && reason !== undefined ? (
        <span className="board-card-blocked" title={reason}>
          {reason}
        </span>
      ) : null}
      {onMarkDone === undefined ? null : (
        <MarkDoneButton onMarkDone={onMarkDone} title={card.title} />
      )}
      {props.layout === "list" ? (
        <OctantCollapsible
          chevron="end"
          chevronSize={12}
          className="code-board__card-details"
          summary={<span>Details</span>}
          summaryProps={{ "aria-label": `Details for ${card.title}` }}
        >
          <dl className="code-board__card-meta">
            {cardDetailRows(card, props.projectName, props.providerLabel, at).map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </OctantCollapsible>
      ) : null}
    </article>
  );
  return onMarkDone === undefined ? (
    face
  ) : (
    <MarkDoneMenu
      onMarkDone={onMarkDone}
      onOpenThread={props.onOpen === undefined ? undefined : onOpenThread}
    >
      {face}
    </MarkDoneMenu>
  );
}

/**
 * What this card adds to its lane's name: what it asks, or that it was cut
 * off or is being recovered. The lane says the rest once in its heading, so a
 * finished card says nothing here.
 */
function cardReason(card: CodeBoardCard): string | undefined {
  if (card.recovery.kind === "recovering" && card.status === "waiting") {
    return `Recovery: ${card.recovery.reasons.map(recoveryReasonLabel).join(", ")}`;
  }
  const reason = threadBoardReasonBesideGroup(card.statusReason);
  return reason === undefined ? undefined : (card.blockingReason ?? reason);
}

/**
 * The line under a card title: what the thread waits on, its latest activity
 * (an executing thread shows that as its live line instead), active runs, and
 * failing checks.
 */
function cardSummary(
  card: CodeBoardCard,
  reason: string | undefined,
): ReadonlyArray<CardFact<ReactNode>> {
  const facts: CardFact<ReactNode>[] = [];
  if (reason !== undefined) facts.push({ key: "waiting", text: reason });
  if (card.childAgents.latestSummary !== undefined && !card.executing) {
    facts.push({ key: "activity", text: card.childAgents.latestSummary });
  }
  if (card.childAgents.active > 0) {
    facts.push({
      key: "child-runs",
      text: `${card.childAgents.active} active ${card.childAgents.active === 1 ? "run" : "runs"}`,
    });
  }
  if (card.checks.state === "failing") {
    facts.push({ key: "checks", text: "Checks failing", className: "fact bad" });
  }
  return facts;
}

/** The card footer: provider, worktree branch and diff size. */
function cardMeta(
  card: CodeBoardCard,
  providerLabel: string | undefined,
  providerKind: string | undefined,
): ThreadBoardCardMetaProps {
  const { worktree, changedFiles } = card;
  return {
    ...(providerLabel === undefined
      ? {}
      : { provider: { label: providerLabel, driverKind: providerKind ?? providerLabel } }),
    ...(worktree.kind === "available" && worktree.head.kind === "branch"
      ? { branch: worktree.head.name }
      : {}),
    // An unchanged tree has nothing to count; "+0 −0" would only be noise.
    ...(changedFiles.kind === "observed" &&
    (changedFiles.insertions > 0 || changedFiles.deletions > 0)
      ? { diff: { insertions: changedFiles.insertions, deletions: changedFiles.deletions } }
      : {}),
  };
}

/** Where a thread's checkout is, in the words the host's board uses. */
function checkoutFactText(kind: CodeBoardCard["checkoutKind"]): string {
  switch (kind) {
    case "managed-worktree":
      return "Managed worktree";
    // A remote root is a folder on another machine, never this host's checkout.
    case "remote-root":
      return "Remote folder";
    case "existing-worktree":
    case "plain-folder":
      return "Current checkout";
  }
}

function cardFacts(
  card: CodeBoardCard,
  projectName: string | undefined,
  providerLabel: string | undefined,
  at: string | undefined,
): ReadonlyArray<CardFact<ReactNode>> {
  const facts: CardFact<ReactNode>[] = [];
  const hasPullRequestSummaries =
    card.pullRequestSummaries.items.length > 0 || card.pullRequestSummaries.hiddenCount > 0;
  if (projectName !== undefined) {
    facts.push({
      key: "project",
      text: projectName,
      icon: <ProjectMark name={projectName} projectId={String(card.projectId)} />,
    });
  }
  facts.push({
    key: "checkout",
    text: checkoutFactText(card.checkoutKind),
  });
  if (card.worktree.kind === "available" && card.worktree.head.kind === "branch") {
    facts.push({
      key: "branch",
      text: card.worktree.head.name,
      icon: <GitBranch aria-hidden="true" className="icon" size={16} />,
    });
  }
  if (card.changedFiles.kind === "observed" && card.changedFiles.changedPathCount > 0) {
    const { changedPathCount, insertions, deletions } = card.changedFiles;
    const files = `${changedPathCount} ${changedPathCount === 1 ? "file" : "files"}`;
    facts.push({
      key: "files",
      text: `${files} +${insertions.toLocaleString("en")} −${deletions.toLocaleString("en")}`,
      content: (
        <>
          {files} <ThreadBoardDiff insertions={insertions} deletions={deletions} />
        </>
      ),
    });
  }
  // The provider's name, not the model's id: the id stays on hover.
  facts.push({
    key: "provider-model",
    text: providerLabel ?? card.modelId,
    title: card.modelId,
  });
  if (card.childAgents.active > 0 || card.childAgents.unacknowledgedResults > 0) {
    const parts: string[] = [];
    if (card.childAgents.active > 0) {
      parts.push(
        `${card.childAgents.active} active ${card.childAgents.active === 1 ? "run" : "runs"}`,
      );
    }
    if (card.childAgents.unacknowledgedResults > 0) {
      parts.push(
        `${card.childAgents.unacknowledgedResults} ${
          card.childAgents.unacknowledgedResults === 1 ? "result" : "results"
        }`,
      );
    }
    facts.push({ key: "child-runs", text: parts.join(" · ") });
  }
  if (card.planProgress.kind === "present") {
    facts.push({
      key: "plan-progress",
      text: `${card.planProgress.done} of ${card.planProgress.total} tasks`,
    });
  }
  if (!hasPullRequestSummaries && card.linkedPullRequest.kind === "linked") {
    const { number, freshness, state } = card.linkedPullRequest;
    const stale = freshness === "stale" ? " · stale" : "";
    facts.push({
      key: "pr",
      text: `#${number}${stale}`,
      content: (
        <>
          <span data-forge-state={state}>#{number}</span>
          {stale}
        </>
      ),
      icon: (
        <GitPullRequest aria-hidden="true" className="icon" data-forge-state={state} size={16} />
      ),
    });
  }
  if (!hasPullRequestSummaries && card.checks.state !== "unknown") {
    facts.push({
      key: "checks",
      text: card.checks.state === "failing" ? "Checks failing" : `Checks ${card.checks.state}`,
      className: card.checks.state === "failing" ? "fact bad" : "fact",
    });
  }
  if (
    !hasPullRequestSummaries &&
    card.reviewState.state !== "unknown" &&
    card.reviewState.state !== "none"
  ) {
    facts.push({
      key: "review",
      text: `Review ${card.reviewState.state.replace("-", " ")}`,
    });
  }
  facts.push({
    key: "delivery",
    text: `${deliveryTargetLabel(card.outcomeKind)}, ${THREAD_DELIVERY_WORDS[card.deliverySatisfaction]}`,
  });
  if (card.followUp) {
    facts.push({
      key: "follow-up",
      text: "Follow-up",
      className: "fact warn",
    });
  }
  if (card.recovery.kind === "recovering") {
    facts.push({ key: "recovery", text: "Recovering" });
  }
  if (
    card.githubFreshness === "stale" ||
    (card.changedFiles.kind === "observed" && card.changedFiles.freshness === "stale") ||
    card.worktree.kind === "unavailable"
  ) {
    facts.push({ key: "stale", text: "Details may be out of date" });
  }
  if (at !== undefined) facts.push({ key: "activity", text: activityLabel(at) });
  return facts;
}

function cardDetailRows(
  card: CodeBoardCard,
  projectName: string | undefined,
  providerLabel: string | undefined,
  at: string | undefined,
): ReadonlyArray<{ readonly label: string; readonly value: ReactNode }> {
  const rows: Array<{ readonly label: string; readonly value: ReactNode }> = [];
  if (projectName !== undefined) rows.push({ label: "Project", value: projectName });
  if (card.worktree.kind === "available") {
    rows.push({
      label:
        card.checkoutKind === "managed-worktree"
          ? "Worktree"
          : card.checkoutKind === "remote-root"
            ? "Remote folder"
            : "Checkout",
      value: card.worktree.path,
    });
  }
  rows.push({
    label: "Provider",
    value: providerLabel === undefined ? String(card.providerInstanceId) : providerLabel,
  });
  rows.push({ label: "Model", value: card.modelId });
  rows.push({
    label: "Delivery",
    value: `${deliveryTargetLabel(card.outcomeKind)}, ${THREAD_DELIVERY_WORDS[card.deliverySatisfaction]}`,
  });
  rows.push({ label: "Reason", value: threadBoardStatusReasonLabel(card.statusReason) });
  if (card.worktree.kind === "available" && card.worktree.head.kind === "branch") {
    rows.push({ label: "Branch", value: card.worktree.head.name });
  }
  if (card.linkedPullRequest.kind === "linked") {
    rows.push({
      label: "Pull request",
      value: (
        <span>
          <span data-forge-state={card.linkedPullRequest.state}>
            #{card.linkedPullRequest.number}
          </span>{" "}
          · {card.linkedPullRequest.state}
          {card.linkedPullRequest.freshness === "stale" ? " · stale" : ""}
        </span>
      ),
    });
  }
  if (card.checks.state !== "unknown") {
    rows.push({
      label: "Checks",
      value: `${card.checks.state}${card.checks.freshness === "stale" ? " · stale" : ""}`,
    });
  }
  if (card.reviewState.state !== "unknown") {
    rows.push({
      label: "Review",
      value: `${card.reviewState.state}${card.reviewState.freshness === "stale" ? " · stale" : ""}`,
    });
  }
  if (card.childAgents.latestSummary !== undefined) {
    rows.push({ label: "Latest child run", value: card.childAgents.latestSummary });
  }
  if (at !== undefined) {
    rows.push({ label: "Last activity", value: absoluteTimeFormatter.format(new Date(at)) });
  }
  return rows;
}

function buildQuery(filters: FilterState): CodeBoardQuery {
  const query: {
    version: 1;
    text?: string;
    statuses?: NonNullable<CodeBoardQuery["statuses"]>;
    projectIds?: ProjectId[];
    followUp?: FilterState["followUp"];
    pullRequest?: FilterState["pullRequest"];
    checks?: FilterState["checks"];
    coordinatorThreadId?: CodeThreadId;
  } = { version: 1 };
  const text = filters.text.trim();
  if (text !== "") query.text = text;
  const statuses = threadBoardQueryStatuses(filters.groups);
  if (statuses !== undefined) query.statuses = statuses;
  if (filters.projectIds.size > 0) {
    query.projectIds = [...filters.projectIds] as ProjectId[];
  }
  if (filters.followUp !== "any") query.followUp = filters.followUp;
  if (filters.pullRequest !== "any") query.pullRequest = filters.pullRequest;
  if (filters.checks !== "any") query.checks = filters.checks;
  if (filters.coordinatorThreadId !== "") {
    query.coordinatorThreadId = filters.coordinatorThreadId as CodeThreadId;
  }
  return query as CodeBoardQuery;
}

function activeFilterLabels(
  filters: FilterState,
  projectNames: ReadonlyMap<string, string>,
  coordinatorTitles: ReadonlyMap<string, string>,
): ReadonlyArray<ActiveFilterLabel> {
  const active: ActiveFilterLabel[] = [];
  const text = filters.text.trim();
  if (text !== "") active.push({ kind: "search", label: `Search: ${text}`, verbatim: true });
  if (filters.groups.size !== THREAD_BOARD_GROUP_ORDER.length) {
    active.push({
      kind: "statuses",
      label: `${filters.groups.size} ${filters.groups.size === 1 ? "status" : "statuses"}`,
    });
  }
  for (const projectId of filters.projectIds) {
    active.push({
      kind: "project",
      label: projectNames.get(projectId) ?? "Selected Project",
      verbatim: true,
    });
  }
  if (filters.pullRequest !== "any") {
    const labels: Readonly<Record<Exclude<FilterState["pullRequest"], "any">, string>> = {
      linked: "Linked PR",
      none: "No PR",
      open: "Open PR",
      merged: "Merged PR",
      closed: "Closed PR",
    };
    active.push({ kind: "pull-request", label: labels[filters.pullRequest] });
  }
  if (filters.checks !== "any") {
    active.push({
      kind: "checks",
      label: `${filters.checks.charAt(0).toUpperCase()}${filters.checks.slice(1)} checks`,
    });
  }
  if (filters.coordinatorThreadId !== "") {
    active.push({
      kind: "coordinator",
      label: `Workers of ${coordinatorTitles.get(filters.coordinatorThreadId) ?? "a coordinator"}`,
      verbatim: true,
    });
  }
  if (filters.pendingRequest !== "any") {
    active.push({
      kind: "pending-request",
      label: filters.pendingRequest === "only" ? "Pending request only" : "No pending request",
    });
  }
  if (filters.followUp !== "any") {
    active.push({
      kind: "follow-up",
      label: filters.followUp === "only" ? "Follow-up only" : "No follow-up",
    });
  }
  return active;
}

function activeFilterSummary(filters: FilterState): string {
  const active: string[] = [];
  if (filters.text.trim() !== "") active.push(`search “${filters.text.trim()}”`);
  if (filters.groups.size !== THREAD_BOARD_GROUP_ORDER.length) {
    active.push(`status ${threadBoardGroupNames(filters.groups)}`);
  }
  if (filters.projectIds.size > 0) active.push("a Project");
  if (filters.pullRequest !== "any") active.push(`pull request ${filters.pullRequest}`);
  if (filters.checks !== "any") active.push(`checks ${filters.checks}`);
  if (filters.pendingRequest !== "any") active.push(`pending request ${filters.pendingRequest}`);
  if (filters.followUp !== "any") active.push(`follow-up ${filters.followUp}`);
  if (filters.coordinatorThreadId !== "") active.push("one coordinator's workers");
  return active.length === 0 ? "No filters are active." : `Active filters: ${active.join("; ")}.`;
}

function deliveryTargetLabel(kind: CodeBoardCard["outcomeKind"]): string {
  switch (kind) {
    case "investigation-result":
      return "Investigation result";
    case "local-implementation":
      return "Local implementation";
    case "opened-pr":
      return "Opened PR";
    case "merged-pr":
      return "Merged PR";
  }
}

function recoveryReasonLabel(reason: CodeThreadMetadataRecoveryReason): string {
  return reason === "project-projection-missing"
    ? "Project data missing"
    : "History needs rebuilding";
}
