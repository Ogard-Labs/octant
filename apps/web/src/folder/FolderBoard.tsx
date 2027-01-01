import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import type {
  WorkBoardCard,
  WorkBoardQuery,
  WorkBoardRecoveryReason,
  WorkBoardView,
  ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import type { ProjectId } from "@octant/contracts/projects";
import { ProjectMark } from "../projects/ProjectMark";
import { ListedThreadActivityContext, useThreadAgeAt } from "../projects/threadRowShortAge";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { ThreadBoardGroup } from "@octant/domain/thread-board-policy";
import { Folder, Search } from "../ui/icons";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ThreadBoardCardFinishedMark,
  ThreadBoardCardLive,
  ThreadBoardCardMeta,
  ThreadBoardCardState,
  ThreadBoardRowFacts,
} from "../threadBoard/ThreadBoardCardParts";
import { ThreadBoardCardRequest } from "../threadBoard/ThreadBoardCardRequest";
import {
  needsYouColumnOldestFirst,
  threadBoardCardGroup,
  threadBoardFilterKeeps,
  threadBoardGroupNames,
  threadBoardGroupsFiltered,
  threadBoardQueryStatuses,
  threadBoardReasonBesideGroup,
} from "../threadBoard/threadBoardGrouping";
import {
  ALL_BOARD_GROUPS,
  BOARD_GROUPINGS,
  BoardFiltersBar,
  BoardFiltersToggle,
  BoardGroupFilter,
  BoardViewMenu,
  boardColumnsChoice,
  boardViewChoice,
  useBoardFiltersBar,
  useBoardRefresh,
  useEmptyLanesFoot,
  cardViewExtras,
  ThreadBoardBody,
} from "../threadBoard/ThreadBoardView";
import {
  useBoardPendingRequests,
  type BoardCardRequest,
  type BoardPendingRequestSource,
} from "../threadBoard/useBoardPendingRequests";
import {
  activityFact,
  defaultBoardStorage,
  firstOrEmpty,
  lastUsefulView,
  readStoredValue,
  type BoardStorage,
  type CardFact,
  type ThreadBoardState,
  type ActiveFilterLabel,
  writeStoredValue,
} from "../threadBoard/threadBoardState";
import { Surface, SurfaceHeader, SurfaceTools } from "../surface/SurfaceHeader";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { OctantSelectField } from "../ui/base/OctantSelect";
import {
  groupWorkBoardCards,
  type WorkBoardColumn,
  type WorkBoardGrouping,
  type WorkBoardProjectRef,
} from "./workBoardGrouping";
import { ThreadBoardPullRequestSummaries } from "../threadBoard/ThreadBoardPullRequestSummaries";

const GROUPING_STORAGE_KEY = "octant.thread.folder.board.grouping";

export interface FolderThreadOpenTarget {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
}

export interface FolderBoardProps {
  readonly loadBoard: (query: WorkBoardQuery) => Promise<WorkBoardView>;
  readonly projects: readonly WorkBoardProjectRef[];
  readonly onOpenThread?: (target: FolderThreadOpenTarget) => void;
  readonly onSelectPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  readonly initialGrouping?: WorkBoardGrouping;
  readonly storage?: Pick<Storage, "getItem" | "setItem">;
  readonly unreadThreadIds?: ReadonlySet<string>;
  readonly providerLabels?: ReadonlyMap<string, string>;
  /** Driver kinds for provider instances, keyed by instance id; picks the provider mark. */
  readonly providerKinds?: ReadonlyMap<string, string>;
  readonly isNarrow?: boolean;
  /** Lets a waiting card answer its thread's question; without it cards look as they always did. */
  readonly pendingRequests?: BoardPendingRequestSource;
}

interface FilterState {
  readonly text: string;
  readonly groups: ReadonlySet<ThreadBoardGroup>;
  readonly projectIds: ReadonlySet<string>;
  readonly followUp: "any" | "only" | "excluded";
  readonly pendingRequest: "any" | "only" | "excluded";
}

const DEFAULT_FILTERS: FilterState = {
  text: "",
  groups: ALL_BOARD_GROUPS,
  projectIds: new Set<string>(),
  followUp: "any",
  pendingRequest: "any",
};

export function FolderBoard(props: FolderBoardProps) {
  const listedAt = useContext(ListedThreadActivityContext);
  const storage: BoardStorage | undefined = props.storage ?? defaultBoardStorage();
  const [grouping, setGrouping] = useState<WorkBoardGrouping>(
    () =>
      props.initialGrouping ??
      readStoredValue(storage, GROUPING_STORAGE_KEY, (value) =>
        value === "status" || value === "project" ? value : undefined,
      ) ??
      "status",
  );
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [allColumns, setAllColumns] = useState(false);
  const [board, setBoard] = useState<ThreadBoardState<WorkBoardView>>({ status: "loading" });
  const [refreshNonce, setRefreshNonce] = useState(0);
  const refresh = useBoardRefresh(board, () => setRefreshNonce((nonce) => nonce + 1));

  const query = useMemo(() => buildQuery(filters), [filters]);
  const queryKey = JSON.stringify(query);
  const pending = useBoardPendingRequests(props.pendingRequests, THREAD_ROUTE.folder, () =>
    setRefreshNonce((nonce) => nonce + 1),
  );

  const searchRef = useRef<HTMLInputElement>(null);
  const firstStatusRef = useRef<HTMLInputElement>(null);
  const filtersBar = useBoardFiltersBar(firstStatusRef);
  const loadBoardRef = useRef(props.loadBoard);
  useEffect(() => {
    loadBoardRef.current = props.loadBoard;
  });

  useEffect(() => {
    let active = true;
    setBoard((previous) => {
      const view = lastUsefulView(previous);
      return view === undefined ? { status: "loading" } : { status: "refreshing", view };
    });
    loadBoardRef.current(query).then(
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
  }, [queryKey, refreshNonce]);

  function changeGrouping(next: WorkBoardGrouping) {
    setGrouping(next);
    writeStoredValue(storage, GROUPING_STORAGE_KEY, next);
  }

  const projectNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const project of props.projects) map.set(String(project.id), project.name);
    return map;
  }, [props.projects]);

  const canSizeColumns = grouping === "status";
  const activeFilters = activeFilterLabels(filters, projectNames);
  const activeAdvancedFilterCount = activeFilters.filter(
    (filter) => filter.kind !== "search",
  ).length;

  const emptyLanes = useEmptyLanesFoot();
  return (
    <Surface
      ariaLabel="Thread board"
      className="code-board"
      measure="wide"
      header={<SurfaceHeader title="Board" refresh={refresh} />}
      {...emptyLanes.foot}
    >
      <SurfaceTools label="Board controls">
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

        <BoardViewMenu
          choices={[
            boardViewChoice({
              label: "Group by",
              value: grouping,
              options: BOARD_GROUPINGS,
              onChange: changeGrouping,
            }),
            ...(canSizeColumns ? [boardColumnsChoice(allColumns, setAllColumns)] : []),
          ]}
        />
      </SurfaceTools>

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

      <ThreadBoardBody<WorkBoardCard, WorkBoardColumn, WorkBoardView>
        activeFilterSummary={
          activeFilterLabels(filters, projectNames).length === 0
            ? undefined
            : activeFilterSummary(filters)
        }
        board={board}
        // One status holds several groups, so the host's answer can bring more
        // than the chips ask for.
        cardsOf={(view) =>
          view.cards.filter((card) =>
            threadBoardFilterKeeps(filters.groups, threadBoardCardGroup(card)),
          )
        }
        copy={{
          eyebrow: "Threads",
          emptyTitle: "No open threads",
          emptyFilteredTitle: "No threads match these filters",
        }}
        groupCards={(cards) =>
          needsYouColumnOldestFirst(
            groupWorkBoardCards(cards, grouping, { projects: props.projects, listedAt }),
            pending.oldestRequestedAt,
          )
        }
        grouping={grouping}
        isNarrow={props.isNarrow === true}
        layout={props.isNarrow === true ? "list" : "columns"}
        onEmptyLanes={emptyLanes.onEmptyLanes}
        onClearFilters={() => {
          setFilters(DEFAULT_FILTERS);
          searchRef.current?.focus();
        }}
        renderCard={(card, presentation) => (
          <WorkBoardCardView
            card={card}
            layout={presentation.layout}
            statusPresentation={presentation.statusPresentation}
            unread={props.unreadThreadIds?.has(String(card.threadId)) === true}
            request={pending.forCard(card)}
            {...cardViewExtras(card, {
              projectNames,
              ...(props.providerLabels === undefined
                ? {}
                : { providerLabels: props.providerLabels }),
              ...(props.providerKinds === undefined ? {} : { providerKinds: props.providerKinds }),
              ...(props.onOpenThread === undefined ? {} : { onOpenThread: props.onOpenThread }),
              ...(props.onSelectPullRequest === undefined
                ? {}
                : { onSelectPullRequest: props.onSelectPullRequest }),
            })}
          />
        )}
        columnMode={canSizeColumns ? (allColumns ? "all" : "focus") : undefined}
        shownGroups={filters.groups}
      />
    </Surface>
  );
}

export function WorkBoardCardView(props: {
  readonly card: WorkBoardCard;
  readonly layout: "card" | "list";
  readonly statusPresentation: "visible" | "screen-reader";
  readonly unread: boolean;
  /** The question or approval this waiting card can answer in place. */
  readonly request?: BoardCardRequest | undefined;
  /** A finished card's Settle, on the Board of every mode. */
  readonly settle?: ReactNode;
  readonly projectName?: string;
  readonly providerLabel?: string;
  readonly providerKind?: string;
  readonly onOpen?: (target: FolderThreadOpenTarget) => void;
  readonly onSelectPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
}) {
  const { card } = props;
  // The thread's own last move, as its sidebar row ages it.
  const at = useThreadAgeAt(String(card.threadId), card.lastMeaningfulActivityAt);
  // A row that asks is as old as its question, which is what its group is ordered by.
  const age = props.request?.entry.request.requestedAt ?? at;
  const group = threadBoardCardGroup(card);
  // The question itself says what the thread waits for.
  const reason =
    props.request !== undefined && group === "needs-you" ? undefined : cardReason(card);
  const className = props.layout === "list" ? "issuerow" : "board-card";
  const onOpenThread = () => props.onOpen?.({ threadId: card.threadId, projectId: card.projectId });
  return (
    <article
      className={className}
      data-follow-up={card.followUp ? "true" : "false"}
      data-group={group}
    >
      <span className={props.layout === "list" ? "issuerow-main" : "board-card-top"}>
        {props.unread ? <span className="sr-only">Unread</span> : null}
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
          <span
            className={props.layout === "list" ? "issuerow-title" : "board-card-title"}
            title={card.title}
          >
            {card.title}
          </span>
        </OctantButton>
        <ThreadBoardCardState
          group={group}
          presentation={props.statusPresentation}
          running={card.executing}
        />
      </span>
      {/* A thread parked on a question shows the question, not a turning
          mark that would contradict it. */}
      {props.layout === "card" && card.executing && props.request === undefined ? (
        <ThreadBoardCardLive summary={card.childRuns.latestSummary} />
      ) : props.layout === "card" && card.childRuns.latestSummary !== undefined ? (
        <span className="board-card-activity">{card.childRuns.latestSummary}</span>
      ) : null}
      {/* A card says what needs the person. The folder, model and artifact
          facts live in the list and on the task. */}
      {props.layout === "list" ? (
        <ThreadBoardRowFacts
          facts={[
            ...(reason === undefined ? [] : [{ key: "waiting", text: reason }]),
            ...cardFacts(
              card,
              props.projectName,
              props.providerLabel,
              props.request !== undefined,
              age,
            ),
          ]}
        />
      ) : (
        <span className="board-card-facts">
          {cardSummary(card, reason, props.request !== undefined).map((fact) => (
            <span
              className={fact.className ?? "fact"}
              key={fact.key}
              title={fact.title ?? fact.text}
            >
              {fact.icon}
              {/* The fact is a flex row, and an ellipsis never applies to a flex
                  container's bare text: the reason was cut mid-letter instead
                  ("…stale or ambiguou"). The text truncates in a box of its own. */}
              <span className="fact__text">{fact.text}</span>
            </span>
          ))}
        </span>
      )}
      {props.layout === "card" ? (
        <ThreadBoardCardMeta
          activity={at ?? null}
          waiting={
            props.request && {
              since: props.request.entry.request.requestedAt,
              now: props.request.now,
            }
          }
          projectId={String(card.projectId)}
          {...(props.projectName === undefined ? {} : { projectName: props.projectName })}
          {...(props.providerLabel === undefined
            ? {}
            : {
                provider: {
                  label: props.providerLabel,
                  driverKind: props.providerKind ?? props.providerLabel,
                },
              })}
          settle={props.settle}
        />
      ) : null}
      <ThreadBoardCardFinishedMark mark={card.finishedReceipt} />
      <ThreadBoardPullRequestSummaries
        {...(props.onSelectPullRequest === undefined
          ? {}
          : { onSelect: props.onSelectPullRequest })}
        summaries={card.pullRequestSummaries}
      />
      {/* What it asks is the card's last part, with the answers at its foot. */}
      {props.request === undefined ? null : (
        <ThreadBoardCardRequest onOpenThread={onOpenThread} request={props.request} />
      )}
      {props.layout === "list" ? props.settle : null}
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
}

/** As on Code's cards: only what the lane's name leaves unsaid. */
function cardReason(card: WorkBoardCard): string | undefined {
  if (card.recovery.kind === "recovering" && card.status === "waiting") {
    return `Recovery: ${card.recovery.reasons.map(recoveryReasonLabel).join(", ")}`;
  }
  const reason = threadBoardReasonBesideGroup(card.statusReason);
  return reason === undefined ? undefined : (card.blockingReason ?? reason);
}

function cardFacts(
  card: WorkBoardCard,
  projectName: string | undefined,
  providerLabel: string | undefined,
  requestShown: boolean,
  at: string | undefined,
): ReadonlyArray<CardFact<ReactNode>> {
  const facts: CardFact<ReactNode>[] = [];
  if (projectName !== undefined) {
    facts.push({
      key: "project",
      text: projectName,
      icon: <ProjectMark name={projectName} projectId={String(card.projectId)} />,
    });
  }
  // The Project's own folder is "." here, and the Project is already named.
  if (card.binding.kind === "bound" && card.binding.workingDirectory !== ".") {
    facts.push({
      key: "binding",
      text: card.binding.workingDirectory,
      icon: <Folder aria-hidden="true" className="icon" size={16} />,
    });
  }
  facts.push({
    key: "provider-model",
    text: providerLabel === undefined ? card.modelId : `${providerLabel} · ${card.modelId}`,
  });
  if (card.activeRequest.kind === "pending" && !requestShown) {
    facts.push(requestFact(card.activeRequest));
  }
  if (card.artifacts.count > 0) {
    const count = card.artifacts.count;
    facts.push({
      key: "artifacts",
      text:
        card.artifacts.latestDisplayName === undefined
          ? `${count} ${count === 1 ? "artifact" : "artifacts"}`
          : card.artifacts.latestDisplayName,
    });
  }
  if (card.citations.count > 0) {
    facts.push({
      key: "citations",
      text: `${card.citations.count} ${card.citations.count === 1 ? "citation" : "citations"}${
        card.citations.staleCount > 0 ? " · stale" : ""
      }`,
    });
  }
  if (card.goal.kind === "present") {
    facts.push({ key: "goal", text: `Goal · ${card.goal.status}` });
  }
  if (card.childRuns.active > 0 || card.childRuns.unacknowledgedResults > 0) {
    const parts: string[] = [];
    if (card.childRuns.active > 0) {
      parts.push(`${card.childRuns.active} active ${card.childRuns.active === 1 ? "run" : "runs"}`);
    }
    if (card.childRuns.unacknowledgedResults > 0) {
      parts.push(
        `${card.childRuns.unacknowledgedResults} ${
          card.childRuns.unacknowledgedResults === 1 ? "result" : "results"
        }`,
      );
    }
    facts.push({ key: "child-runs", text: parts.join(" · ") });
  }
  if (card.followUp) {
    facts.push({ key: "follow-up", text: "Follow-up", className: "fact warn" });
  }
  if (card.recovery.kind === "recovering") {
    facts.push({ key: "recovery", text: "Recovering" });
  }
  if (card.staleEvidence) {
    facts.push({ key: "stale", text: "Stale evidence" });
  }
  if (at !== undefined) facts.push({ key: "activity", ...activityFact(at) });
  return facts;
}

/** The line that names what the thread asks, when the card does not carry the question itself. */
function requestFact(
  request: Extract<WorkBoardCard["activeRequest"], { readonly kind: "pending" }>,
): CardFact<ReactNode> {
  return {
    key: "request",
    text:
      request.requestKind === "approval"
        ? `Approval: ${request.summary}`
        : `Input: ${request.summary}`,
    className: "fact warn",
  };
}

/**
 * The card face: what needs the person. Its line names where it is and who runs it.
 */
function cardSummary(
  card: WorkBoardCard,
  reason: string | undefined,
  requestShown: boolean,
): ReadonlyArray<CardFact<ReactNode>> {
  const facts: CardFact<ReactNode>[] = [];
  if (reason !== undefined) facts.push({ key: "waiting", text: reason });
  if (card.activeRequest.kind === "pending" && !requestShown) {
    facts.push(requestFact(card.activeRequest));
  }
  if (card.followUp) facts.push({ key: "follow-up", text: "Follow-up", className: "fact warn" });
  if (card.recovery.kind === "recovering") facts.push({ key: "recovery", text: "Recovering" });
  if (card.goal.kind === "present") facts.push({ key: "goal", text: `Goal · ${card.goal.status}` });
  return facts;
}

function cardDetailRows(
  card: WorkBoardCard,
  projectName: string | undefined,
  providerLabel: string | undefined,
  at: string | undefined,
): ReadonlyArray<{ readonly label: string; readonly value: string }> {
  const rows: Array<{ readonly label: string; readonly value: string }> = [];
  if (projectName !== undefined) rows.push({ label: "Project", value: projectName });
  if (card.binding.kind === "bound") {
    rows.push({ label: "Working directory", value: card.binding.workingDirectory });
    if (card.binding.bindingRevisionId !== undefined) {
      rows.push({ label: "Binding revision", value: String(card.binding.bindingRevisionId) });
    }
  }
  rows.push({
    label: "Provider",
    value: providerLabel === undefined ? String(card.providerInstanceId) : providerLabel,
  });
  rows.push({ label: "Model", value: card.modelId });
  const reason = threadBoardReasonBesideGroup(card.statusReason);
  if (reason !== undefined) rows.push({ label: "Reason", value: reason });
  if (card.activeRequest.kind === "pending") {
    rows.push({ label: "Active request", value: card.activeRequest.summary });
  }
  if (card.goal.kind === "present") {
    rows.push({ label: "Goal", value: `${card.goal.status} · ${card.goal.objective}` });
  }
  if (card.childRuns.latestSummary !== undefined) {
    rows.push({ label: "Latest agent", value: card.childRuns.latestSummary });
  }
  if (at !== undefined) {
    rows.push({ label: "Last activity", value: absoluteTimeFormatter.format(new Date(at)) });
  }
  return rows;
}

function buildQuery(filters: FilterState): WorkBoardQuery {
  const query: {
    version: 1;
    text?: string;
    statuses?: NonNullable<WorkBoardQuery["statuses"]>;
    projectIds?: ProjectId[];
    followUp?: FilterState["followUp"];
    pendingRequest?: FilterState["pendingRequest"];
  } = { version: 1 };
  const text = filters.text.trim();
  if (text !== "") query.text = text;
  const statuses = threadBoardQueryStatuses(filters.groups);
  if (statuses !== undefined) query.statuses = statuses;
  if (filters.projectIds.size > 0) {
    query.projectIds = [...filters.projectIds] as ProjectId[];
  }
  if (filters.followUp !== "any") query.followUp = filters.followUp;
  if (filters.pendingRequest !== "any") query.pendingRequest = filters.pendingRequest;
  return query as WorkBoardQuery;
}

function activeFilterLabels(
  filters: FilterState,
  projectNames: ReadonlyMap<string, string>,
): ReadonlyArray<ActiveFilterLabel> {
  const active: ActiveFilterLabel[] = [];
  const text = filters.text.trim();
  if (text !== "") active.push({ kind: "search", label: `Search: ${text}`, verbatim: true });
  if (threadBoardGroupsFiltered(filters.groups)) {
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
  if (threadBoardGroupsFiltered(filters.groups)) {
    active.push(`status ${threadBoardGroupNames(filters.groups)}`);
  }
  if (filters.projectIds.size > 0) active.push("a Project");
  if (filters.pendingRequest !== "any") active.push(`pending request ${filters.pendingRequest}`);
  if (filters.followUp !== "any") active.push(`follow-up ${filters.followUp}`);
  return active.length === 0 ? "No filters are active." : `Active filters: ${active.join("; ")}.`;
}

function recoveryReasonLabel(reason: WorkBoardRecoveryReason): string {
  return reason === "project-projection-missing"
    ? "Project data missing"
    : "Binding revision mismatch";
}
