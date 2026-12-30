import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/work-list.css";
import "../styles/inbox.css";
import type { GithubCatalogueReadResponse } from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type {
  DecisionSuggestion,
  ThreadPendingRequest,
  WaitingAsk,
} from "@octant/contracts/pending-requests";
import type { GithubAssignedWorkPage } from "@octant/contracts";
import type { AssignedLinearIssuesList } from "./loadAssignedLinearIssues";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { Issue, Filter, Inbox } from "../ui/icons";
import { pullRequestStateMark } from "../checkout/pullRequestState";
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { InboxNavigationContext } from "./inboxNavigation";
import type { ThreadAttentionSignal } from "../notifications/threadAttention";
import type { DecisionAccess, PairedDecisions } from "../decisions/decisionAccess";
import {
  decisionGroups,
  DecisionRequestCard,
  DecisionSections,
  PairedDecisionCards,
} from "../decisions/DecisionsView";
import { PendingRequestRow } from "../pendingRequests/PendingRequestRow";
import { OFFER_RESTART_NOTICE, WaitingAskRow } from "../pendingRequests/WaitingAskRow";
import { WorkflowQuestionRow } from "../pendingRequests/WorkflowQuestionRow";
import { workflowQuestionsForModes } from "../pendingRequests/workflowQuestionsForModes";
import { useWorkflowRunsAccess } from "../automation/workflows/workflowRunsAccess";
import { workflowQuestionChoices } from "../palette/workflowQuestionCommands";
import {
  canAnswerWaitingAsk,
  isFindOnlyPendingRequest,
  isLeadApprovalPendingRequest,
  isLeadQuestionPendingRequest,
  pendingRequestChoices,
} from "../pendingRequests/pendingRequests";
import {
  usePendingRequestRows,
  type PendingRequestRowEntry,
  type PendingRequestRowsSource,
} from "../pendingRequests/usePendingRequestRows";
import { Surface, SurfaceHeader, useAnsweredAt } from "../surface/SurfaceHeader";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantTabs, OctantTabsList, OctantTabsPanel, OctantTabsTab } from "../ui/base/OctantTabs";
import { OctantStatusDot } from "../ui/base/OctantStatusDot";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { useMinuteNow, useMinuteTick } from "../polling/useMinuteTick";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  assignedLinearIssueState,
  assignedWorkMeta,
  assignedWorkState,
  INBOX_FILTERS,
  assignedWorkSeenKey,
  groupInboxByProject,
  inboxAskItem,
  inboxAttentionMeta,
  inboxAttentionState,
  inboxFilterCounts,
  inboxRequestItem,
  inboxWaitingItems,
  inboxThreadKey,
  linearIssueSeenKey,
  matchesInboxFilter,
  unseenAssignedItemCount,
  type InboxAttentionItem,
  type InboxFilter,
  type InboxWaitingItem,
} from "./inboxModel";
import { InboxFinishedSection, useInboxFinishedThreads } from "./InboxFinished";
import { markInboxKeySeen, useSeenInboxKeys } from "./inboxSeen";
import type { ThreadBoardSource } from "../threadBoard/readThreadBoard";
import type { SettleListed } from "../threadBoard/SettleThread";
import { StatusMark } from "../ui/StatusMark";
import { ProjectMark } from "../projects/ProjectMark";
import { OctantAlert } from "../ui/base/OctantAlert";
import { interfaceLocale } from "../theme/interfaceLocale";

/**
 * The window's pending-request reader, for the decisions finished turns asked
 * and the subagents waiting on the person. Absent in a remote window, which
 * has no such source.
 */
export interface InboxDecisionSource extends PendingRequestRowsSource {
  readonly projectNames: ReadonlyMap<string, string>;
  /** Each worker's coordinator title, by worker thread id, from the window's thread list. */
  readonly coordinatorTitles?: ReadonlyMap<string, string>;
  /**
   * Opens the thread, where Reply… lets the person type their own answer; for a
   * waiting subagent, opens the thread's Agents tool on that subagent.
   */
  readonly onOpenThread: (request: ThreadPendingRequest | DecisionSuggestion) => void;
  /** Opens the thread of an ask a host service holds, where its own card answers it. */
  readonly onOpenAsk?: ((ask: WaitingAsk) => void) | undefined;
}

export interface InboxViewProps {
  readonly attentionItems: ReadonlyArray<InboxAttentionItem>;
  readonly decisions?: InboxDecisionSource;
  /** The window-wide read includes earlier turns, suggestions and paired hosts. */
  readonly decisionAccess?: DecisionAccess;
  readonly onOpenThread: (signal: ThreadAttentionSignal) => void;
  /** The Board's reads, for the finished threads under what needs an answer; absent hides them. */
  readonly finished?: ThreadBoardSource | undefined;
  /** Settle on a finished thread's row; absent where the window cannot send it. */
  readonly settleListed?: SettleListed | undefined;
  /** Absent while the GitHub issues read is not connected; hides the section. */
  readonly loadAssignedGithubWork?: () => Promise<GithubCatalogueReadResponse>;
  /** Absent while Linear issue browsing is not connected; hides the section. */
  readonly loadAssignedLinearIssues?: () => Promise<AssignedLinearIssuesList>;
  /** Opens the full Linear issue browser when the inbox list is incomplete. */
  readonly onOpenLinearIssues?: () => void;
  /** The one action from an empty Inbox: start a thread in the current mode. */
  readonly onStartThread?: () => void;
}

/** The empty list's title. It claims no more than it knows: finished threads may stand below. */
const NOTHING_ASKED = "Nothing needs you";

type GithubSection =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly page: GithubAssignedWorkPage }
  | { readonly kind: "refreshing"; readonly page: GithubAssignedWorkPage }
  | { readonly kind: "failed"; readonly message: string };

type LinearSection =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly page: AssignedLinearIssuesList }
  | { readonly kind: "refreshing"; readonly page: AssignedLinearIssuesList }
  | { readonly kind: "failed"; readonly message: string };

/**
 * Everything waiting on the user, in one glance: threads blocked on an
 * approval or question, decisions finished turns asked (answered right here,
 * as the thread's next turn), and open GitHub/Linear work assigned to the
 * connected accounts. The finished threads the Board lists stand below, with a
 * count of their own: they ask nothing. Rows are pointers — a thread opens in its own
 * surface, external work opens where it lives — so the inbox never becomes a
 * fourth browser. A source that fails reports on its own section; the others
 * still render.
 */
export function InboxView(props: InboxViewProps) {
  const navigation = useContext(InboxNavigationContext);
  const body = useRef<HTMLDivElement>(null);
  const restoreScroll = useRef(navigation?.position?.scrollTop);
  const [github, setGithub] = useState<GithubSection>({ kind: "loading" });
  const [linear, setLinear] = useState<LinearSection>({ kind: "loading" });
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [filter, setFilter] = useState<InboxFilter>(navigation?.position?.filter ?? "all");
  const [filtersOpen, setFiltersOpen] = useState(navigation?.position?.filtersOpen ?? false);
  // The bar Filter shows is named by Filter's aria-controls, one per tab.
  const filtersId = useId();
  // GitHub and Linear filter to what the person has not opened yet; Needs you
  // keeps its own filters. Every tab has the same Filter beside its tabs.
  const [unseenOnly, setUnseenOnly] = useState(false);
  const [chosenRequest, setChosenRequest] = useState(navigation?.position?.current);
  const [tab, setTab] = useState("Needs you");
  const seenKeys = useSeenInboxKeys();
  const loadGithub = props.loadAssignedGithubWork;
  const loadLinear = props.loadAssignedLinearIssues;
  const activeTab =
    (tab === "GitHub" && loadGithub === undefined) || (tab === "Linear" && loadLinear === undefined)
      ? "Needs you"
      : tab;
  const filtersBarId = (label: string) => `${filtersId}-${label.replace(/\s+/g, "-")}`;
  const filtersBarShown =
    filtersOpen &&
    (activeTab === "GitHub" ? "page" in github : activeTab === "Linear" ? "page" in linear : true);
  const githubUnseen = "page" in github ? unseenGithubSummary(github.page, seenKeys) : undefined;
  const githubUnseenCount =
    "page" in github
      ? github.page.items.filter((item) => !seenKeys.has(assignedWorkSeenKey(item))).length
      : 0;
  const linearUnseen =
    "page" in linear ? unseenAssignedItemCount([], linear.page.rows, seenKeys) : 0;

  useEffect(() => {
    if (loadGithub === undefined) return;
    let cancelled = false;
    // A refresh keeps the rows already on screen; only the first read shows a
    // loading line.
    setGithub((previous) =>
      previous.kind === "ready" ? { kind: "refreshing", page: previous.page } : previous,
    );
    loadGithub().then(
      (response) => {
        if (cancelled) return;
        if (response.kind === "assigned-work") {
          setGithub({ kind: "ready", page: response.page });
        } else if (response.kind === "unavailable") {
          setGithub({ kind: "failed", message: "GitHub is unavailable right now." });
        } else {
          setGithub({
            kind: "failed",
            message: "Octant could not read GitHub's reply. Refresh to try again.",
          });
        }
      },
      (error: unknown) => {
        if (cancelled) return;
        setGithub({
          kind: "failed",
          message:
            error instanceof Error && error.message !== ""
              ? error.message
              : "GitHub could not be reached. Refresh to try again.",
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [loadGithub, refreshNonce]);

  useEffect(() => {
    if (loadLinear === undefined) return;
    let cancelled = false;
    setLinear((previous) =>
      previous.kind === "ready" ? { kind: "refreshing", page: previous.page } : previous,
    );
    loadLinear().then(
      (page) => {
        if (!cancelled) setLinear({ kind: "ready", page });
      },
      (error: unknown) => {
        if (cancelled) return;
        setLinear({
          kind: "failed",
          message:
            error instanceof Error && error.message !== ""
              ? error.message
              : "Linear could not be reached. Refresh to try again.",
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [loadLinear, refreshNonce]);

  function markSeen(key: string) {
    markInboxKeySeen(key);
  }

  const externalSectionsPresent = loadGithub !== undefined || loadLinear !== undefined;
  const now = useMinuteNow(props.decisionAccess?.decisions.now ?? 0);
  const source = props.decisionAccess?.decisions ?? props.decisions;
  const decisions: InboxDecisionSource | undefined = source && {
    ...source,
    now: props.decisionAccess ? now : source.now,
    onOpenThread: fromInbox(source.onOpenThread),
    ...(source.onOpenAsk ? { onOpenAsk: fromInbox(source.onOpenAsk) } : {}),
  };
  const access =
    props.decisionAccess && decisions
      ? {
          ...props.decisionAccess,
          decisions,
          onOpenSource: fromInbox(props.decisionAccess.onOpenSource),
        }
      : undefined;
  const read = access?.decisions.shared?.read;
  const localUnavailable = read?.status === "ready" && read.unavailable;
  const truncated = read?.status === "ready" && read.truncated;
  const rows = usePendingRequestRows(decisions);
  const {
    rows: requestRows,
    answer,
    defer,
    asks,
    workflowQuestionRead,
    answerAsk,
    offerLostInRestart,
    refresh,
  } = rows;
  const loading = access !== undefined && requestRows === undefined;
  useLayoutEffect(() => {
    if (loading || restoreScroll.current === undefined || !body.current) return;
    body.current.scrollTop = restoreScroll.current;
    restoreScroll.current = undefined;
  }, [loading]);
  const workflowRuns = useWorkflowRunsAccess();
  const finished = useInboxFinishedThreads(
    props.finished,
    `${String(source?.feedRevision ?? 0)}:${String(refreshNonce)}`,
  );
  // Questions use their exact pending request so attention deferral does not
  // hide an execution approval or create a duplicate thread attention row.
  const decisionRows = (localUnavailable ? [] : (requestRows ?? [])).filter(
    (entry) =>
      access !== undefined ||
      entry.request.kind === "question" ||
      entry.request.kind === "decision" ||
      isFindOnlyPendingRequest(entry.request),
  );
  // A thread whose agent waits on its own approval or question is listed once,
  // as that request, rather than again as the thread's attention signal for it.
  const approving = threadsWith(
    decisionRows,
    (request) => request.kind === "approval" || isLeadApprovalPendingRequest(request),
  );
  const asking = threadsWith(
    decisionRows,
    (request) => request.kind === "question" || isLeadQuestionPendingRequest(request),
  );
  const attentionItems = props.attentionItems.filter(
    (item) =>
      !(item.signal.reason === "approval-required" && approving.has(inboxThreadKey(item.signal))) &&
      !(item.signal.reason === "question-asked" && asking.has(inboxThreadKey(item.signal))),
  );

  const waiting = [
    // Built here rather than in the shared Inbox model, so the workflow rows'
    // code loads with this view and not at start-up.
    ...workflowQuestionsForModes(workflowQuestionRead, decisions?.modes).map(
      (question): InboxWaitingItem => ({
        kind: "workflow",
        question,
        key: `workflow:${String(question.runId)}:${question.requestId}:${String(question.attempt)}`,
        projectKey: String(question.projectId),
        urgent: false,
        deferred: false,
        since: Date.parse(question.requestedAt),
      }),
    ),
    ...inboxWaitingItems(
      decisions === undefined ? [] : decisionRows,
      attentionItems,
      decisions?.now ?? 0,
      decisions === undefined ? [] : asks,
    ),
  ].filter((item) => access === undefined || !item.deferred);
  // Open requests belong in their Project, next to the threads waiting for
  // attention. Keep suggestions and snoozed items in their own sections.
  const sections =
    access === undefined || localUnavailable ? [] : decisionGroups(access.decisions, rows);
  const suggestions = sections.find(({ title }) => title === "Suggested")?.items.length ?? 0;
  const visibleSections = sections.filter(({ title }) =>
    title === "Suggested"
      ? filter === "all" || filter === "decide"
      : title === "Later" && filter === "all",
  );
  const pairedOpen = (access?.paired?.asks ?? [])
    .filter(({ readOnly }) => !readOnly)
    .map((ask) => ({
      ask,
      item:
        "askId" in ask.request
          ? inboxAskItem(ask.request)
          : inboxRequestItem({ request: ask.request, unlisted: false }, now),
    }))
    .filter(({ item }) => !item.deferred);
  const pairedSource = access?.paired;
  const pairedWaiting = pairedSource?.waiting ?? [];
  const paired: PairedDecisions | undefined = pairedSource && {
    ...pairedSource,
    waiting: filter === "all" || filter === "stuck" ? pairedWaiting : [],
    asks:
      filter === "all"
        ? pairedSource.asks
        : pairedOpen.filter(({ item }) => matchesInboxFilter(item, filter)).map(({ ask }) => ask),
    onOpen(hostId, threadId) {
      remember(THREAD_ROUTE.checkout, threadId, hostId);
      pairedSource.onOpen(hostId, threadId);
    },
  };
  const pairedUnavailable = (paired?.failures?.length ?? 0) > 0;
  const unavailable = localUnavailable || pairedUnavailable;
  const requestCounts = inboxFilterCounts(
    [...waiting, ...pairedOpen.map(({ item }) => item)],
    suggestions,
    finished.threads.length,
  );
  const showFinished = filter === "all" || filter === "finished";
  const finishedCount = showFinished ? finished.threads.length : 0;
  const pairedAsks = (paired?.asks.length ?? 0) + (paired?.waiting?.length ?? 0) > 0;
  const showSections = visibleSections.length > 0 || pairedAsks;
  const counts = {
    ...requestCounts,
    all: requestCounts.all + pairedWaiting.length,
    stuck: requestCounts.stuck + pairedWaiting.length,
  };
  // Suggested has a heading and a count of its own, so this heading counts what
  // stands under it. Every filter still counts what it would list.
  const standingUnder =
    filter === "finished"
      ? 0
      : counts[filter] - (filter === "all" || filter === "decide" ? suggestions : 0);
  const quiet =
    counts.all === 0 && filter === "all" && !loading && !unavailable && !truncated && !showSections;
  // Read, with nothing to answer, while finished threads are listed: the page
  // is about those, and one line under its title says that nothing asks.
  const nothingAsked = quiet && finishedCount > 0;
  const projectNames = new Map([
    ...attentionItems.flatMap((item) =>
      item.signal.projectId === undefined || item.projectName === undefined
        ? []
        : [[item.signal.projectId, item.projectName] as const],
    ),
    ...(decisions?.projectNames ?? []),
  ]);
  const groups = groupInboxByProject(
    waiting.filter((item) => matchesInboxFilter(item, filter)),
    projectNames,
  );
  // Only other computers ask: their rows are what Needs you counts.
  const pairedAlone = groups.length === 0 && visibleSections.length === 0;
  const choices = new Set(
    groups
      .flatMap((group) => group.items)
      .filter((item) =>
        item.kind === "workflow"
          ? // A workflow question opens like a thread's question when the row
            // can answer one of its choices itself.
            workflowRuns !== undefined &&
            workflowQuestionChoices(item.question).some((choice) => !choice.requireReason)
          : item.kind === "request" &&
            !item.deferred &&
            !item.entry.unlisted &&
            pendingRequestChoices(item.entry.request).length > 0,
      )
      .map((item) => item.key),
  );
  const current =
    chosenRequest !== undefined && choices.has(chosenRequest)
      ? chosenRequest
      : choices.values().next().value;
  const activeFilter = INBOX_FILTERS.find((entry) => entry.id === filter);

  function remember(mode: ThreadRoute, threadId: string, pairedHostId?: string) {
    navigation?.visit({
      mode,
      threadId,
      ...(pairedHostId === undefined ? {} : { pairedHostId }),
      position: { filter, filtersOpen, current, scrollTop: body.current?.scrollTop ?? 0 },
    });
  }

  function openThread(signal: ThreadAttentionSignal) {
    remember(signal.source, signal.threadId);
    props.onOpenThread(signal);
  }

  // The Decisions panel shares the same source. Only Inbox rows start a return trip.
  function fromInbox<T extends { readonly mode: ThreadRoute; readonly threadId: string }>(
    open: (row: T) => void,
  ) {
    return (row: T) => {
      remember(row.mode, row.threadId);
      open(row);
    };
  }

  // A page left open past midnight must change its date, in a remote window
  // too, which has no decision source and so no app clock. The page keeps its
  // own minute tick, cleared on unmount.
  const today = useMinuteTick();
  const githubPage = "page" in github ? github.page : github.kind;
  const linearPage = "page" in linear ? linear.page : linear.kind;
  const settled =
    (access === undefined || read?.status === "ready") &&
    finished.status !== "loading" &&
    (loadGithub === undefined || githubPage !== "loading") &&
    (loadLinear === undefined || linearPage !== "loading");
  const updatedAt = useAnsweredAt(settled, [read, finished.status, githubPage, linearPage]);

  return (
    <Surface
      ariaLabel="Inbox"
      bodyRef={body}
      className="inbox-page"
      header={
        <SurfaceHeader
          actions={
            <OctantButton
              aria-controls={filtersBarShown ? filtersBarId(activeTab) : undefined}
              aria-expanded={filtersOpen}
              aria-label="Inbox filters"
              className="inbox-page__filter"
              onClick={() => setFiltersOpen(!filtersOpen)}
              type="button"
              variant="outline"
            >
              <Filter aria-hidden="true" size={16} />
              <span>Filter</span>
              {(activeTab === "Needs you" ? filter === "all" : !unseenOnly) ? null : (
                <OctantStatusDot small tone="accent" className="work-list__active-dot" />
              )}
            </OctantButton>
          }
          title="Inbox"
          {...(externalSectionsPresent || access !== undefined || finished.status !== "off"
            ? {
                refresh: {
                  label: "Refresh Inbox",
                  updatedAt,
                  busy: !settled || github.kind === "refreshing" || linear.kind === "refreshing",
                  onRefresh: () => {
                    if (access !== undefined) refresh();
                    setRefreshNonce((nonce) => nonce + 1);
                  },
                },
              }
            : {})}
          {...(counts.all > 0
            ? { detail: inboxDateLine(counts.urgent, today.getTime()) }
            : nothingAsked
              ? { detail: NOTHING_ASKED }
              : {})}
        />
      }
    >
      <OctantTabs
        className="inbox-page__cards"
        value={activeTab}
        onValueChange={(value) => {
          if (typeof value === "string") setTab(value);
        }}
      >
        {/* With no other source and nothing asked, the heading would stand over
            nothing; the line under the title or the empty state says it. */}
        <div
          className="inbox-page__toolbar"
          hidden={
            !externalSectionsPresent &&
            // Finished lists nothing that needs the person, and its rows stand
            // under headings of their own.
            (filter === "finished" ||
              (!filtersOpen &&
                (quiet ||
                  (standingUnder === 0 && visibleSections.length > 0 && !unavailable && !loading))))
          }
        >
          <OctantTabsList aria-label="Inbox sections">
            <OctantTabsTab value="Needs you">
              Needs you{" "}
              {standingUnder === 0 ? null : <span className="oct-meta">{standingUnder}</span>}
            </OctantTabsTab>
            {loadGithub === undefined ? null : (
              <InboxSourceTab count={githubUnseenCount} label="GitHub" unseen={githubUnseen} />
            )}
            {loadLinear === undefined ? null : (
              <InboxSourceTab
                count={linearUnseen}
                label="Linear"
                unseen={
                  linearUnseen === 0
                    ? undefined
                    : `${linearUnseen} unseen assigned ${linearUnseen === 1 ? "issue" : "issues"}`
                }
              />
            )}
          </OctantTabsList>
        </div>
        <InboxCard
          actions={
            !filtersOpen ? null : (
              <OctantToggleGroup<InboxFilter>
                aria-label="Filter the Inbox"
                className="inbox-card__filters"
                onValueChange={(value) => {
                  const next = INBOX_FILTERS.find((entry) => entry.id === value[0]);
                  if (next !== undefined) setFilter(next.id);
                }}
                value={[filter]}
              >
                {INBOX_FILTERS.filter(
                  ({ id }) => id !== "finished" || props.finished !== undefined,
                ).map((entry) => (
                  <OctantToggleGroupItem key={entry.id} value={entry.id}>
                    {entry.label}
                    <span className="oct-meta">{counts[entry.id]}</span>
                  </OctantToggleGroupItem>
                ))}
              </OctantToggleGroup>
            )
          }
          actionsId={filtersBarId("Needs you")}
          label="Needs you"
        >
          {localUnavailable ? (
            <OctantEmpty
              state="warning"
              title="Could not load decisions"
              action={{ label: "Try again", onClick: refresh }}
            />
          ) : loading ? (
            <OctantEmpty state="loading" title="Loading decisions" />
          ) : truncated ? (
            <OctantAlert layout="row" tone="warning">
              More decisions are waiting. Resolve an item to see more.
            </OctantAlert>
          ) : null}
          {!offerLostInRestart ? null : (
            <p className="oct-row-detail inbox-card__note" role="status">
              {OFFER_RESTART_NOTICE}
            </p>
          )}
          {groups.length === 0 && !showSections && !unavailable && !loading && !truncated ? (
            // The page is not empty: the finished threads stand right below, and
            // the line under the title says that nothing asks.
            finishedCount > 0 ? null : (
              <div className="surface-page-empty">
                <OctantEmpty
                  icon={<Inbox size={24} />}
                  layout="line"
                  {...(filter === "all"
                    ? { title: NOTHING_ASKED, detail: activeFilter?.empty ?? "" }
                    : { title: activeFilter?.empty ?? "" })}
                  {...(filter !== "all"
                    ? {
                        action: (
                          <OctantButton
                            onClick={() => setFilter("all")}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Show all
                          </OctantButton>
                        ),
                      }
                    : props.onStartThread !== undefined
                      ? {
                          action: (
                            <OctantButton
                              onClick={props.onStartThread}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              Start a thread
                            </OctantButton>
                          ),
                        }
                      : {})}
                />
              </div>
            )
          ) : (
            groups.map((group) => {
              // One open question names its Project itself, so no heading does.
              const headless =
                group.items.length === 1 &&
                group.items[0]?.key === current &&
                group.projectKey !== "";
              return (
                <section
                  aria-label={group.name}
                  className="inbox-group"
                  key={group.projectKey === "" ? "no-project" : group.projectKey}
                >
                  {headless ? null : (
                    <h3 className="inbox-group__head">
                      <ProjectMark
                        name={group.name}
                        {...(group.projectKey === "" ? {} : { projectId: group.projectKey })}
                      />
                      <span className="oct-row-label">{group.name}</span>
                      {/* One group's count is the tab's own, said just above it. */}
                      {groups.length === 1 ? null : (
                        <span className="oct-meta">{group.items.length}</span>
                      )}
                      {group.urgentCount === 0 ? null : (
                        <span className="oct-meta inbox-view__urgent">{`${group.urgentCount} urgent`}</span>
                      )}
                    </h3>
                  )}
                  <ul className="page-list">
                    {group.items.map((item) =>
                      item.kind === "request" ? (
                        <li
                          className={
                            access
                              ? "surface-row inbox-row decisions-view__card"
                              : "surface-row inbox-row"
                          }
                          data-open={item.key === current || undefined}
                          key={item.key}
                        >
                          {access ? (
                            <DecisionRequestCard
                              {...access}
                              entry={item.entry}
                              projectInHeading={!headless}
                              rows={rows}
                              onShowChoices={
                                item.key !== current && choices.has(item.key)
                                  ? () => setChosenRequest(item.key)
                                  : undefined
                              }
                            />
                          ) : (
                            <PendingRequestRow
                              presentation="inbox"
                              onShowChoices={
                                item.key !== current && choices.has(item.key)
                                  ? () => setChosenRequest(item.key)
                                  : undefined
                              }
                              coordinatorTitle={decisions?.coordinatorTitles?.get(
                                String(item.entry.request.threadId),
                              )}
                              onDefer={defer}
                              now={decisions?.now ?? 0}
                              onAnswer={answer}
                              onOpenThread={(request) => decisions?.onOpenThread(request)}
                              projectName={decisions?.projectNames.get(
                                String(item.entry.request.projectId),
                              )}
                              request={item.entry.request}
                              settled={item.entry.unlisted}
                            />
                          )}
                        </li>
                      ) : item.kind === "workflow" ? (
                        <li
                          className="surface-row inbox-row"
                          data-open={item.key === current || undefined}
                          key={item.key}
                        >
                          <WorkflowQuestionRow
                            now={decisions?.now ?? 0}
                            onAnswered={refresh}
                            onShowChoices={
                              item.key !== current && choices.has(item.key)
                                ? () => setChosenRequest(item.key)
                                : undefined
                            }
                            presentation="inbox"
                            projectName={decisions?.projectNames.get(
                              String(item.question.projectId),
                            )}
                            question={item.question}
                          />
                        </li>
                      ) : item.kind === "ask" ? (
                        <li className="surface-row inbox-row" key={item.key}>
                          <WaitingAskRow
                            ask={item.ask}
                            now={decisions?.now ?? 0}
                            onAnswer={
                              canAnswerWaitingAsk(decisions?.askClients, item.ask)
                                ? answerAsk
                                : undefined
                            }
                            onOpenThread={(ask) => decisions?.onOpenAsk?.(ask)}
                            projectName={
                              item.ask.projectId === undefined
                                ? undefined
                                : decisions?.projectNames.get(String(item.ask.projectId))
                            }
                          />
                        </li>
                      ) : (
                        <li className="surface-row inbox-row" key={item.key}>
                          <div className="page-row">
                            <OctantButton
                              className="page-row__open"
                              onClick={() => openThread(item.item.signal)}
                              type="button"
                              variant="bare"
                            >
                              <span className="page-row__title">
                                {item.item.signal.title}
                                {item.item.signal.detail === undefined ? null : (
                                  <span className="oct-meta">{item.item.signal.detail}</span>
                                )}
                              </span>
                              <span className="page-row__meta">
                                <StatusMark state={inboxAttentionState(item.item)} />
                                <span>{inboxAttentionMeta(item.item)}</span>
                              </span>
                            </OctantButton>
                          </div>
                        </li>
                      ),
                    )}
                  </ul>
                </section>
              );
            })
          )}
          {access && (showSections || pairedUnavailable) ? (
            <div className="decisions-view" data-alone={pairedAlone ? "true" : undefined}>
              <DecisionSections {...access} groups={visibleSections} rows={rows} />
              {paired && (pairedAsks || pairedUnavailable) ? (
                <PairedDecisionCards alone={pairedAlone} paired={paired} now={now} />
              ) : null}
            </div>
          ) : null}
          {showFinished ? (
            <InboxFinishedSection
              finished={finished}
              now={today.getTime()}
              onOpenThread={openThread}
              projectNames={projectNames}
              settleListed={props.settleListed}
            />
          ) : null}
        </InboxCard>
        <div className="inbox-page__side">
          {loadGithub === undefined ? null : (
            <InboxCard
              actions={
                !filtersOpen || !("page" in github) ? null : (
                  <InboxSeenFilter
                    label="Filter GitHub work"
                    onChange={setUnseenOnly}
                    total={github.page.items.length}
                    unseen={githubUnseenCount}
                    unseenOnly={unseenOnly}
                  />
                )
              }
              actionsId={filtersBarId("GitHub")}
              label="GitHub"
            >
              {github.kind === "loading" ? (
                <InboxSkeletonRow label="Loading assigned work…" />
              ) : github.kind === "failed" ? (
                <OctantAlert className="inbox-card__note" tone="warning">
                  {github.message}
                </OctantAlert>
              ) : github.page.items.length === 0 ? (
                <p className="oct-row-detail inbox-card__note" role="status">
                  Nothing is assigned to you.
                </p>
              ) : (
                <>
                  {github.page.freshness.status === "stale" ? (
                    <p className="oct-row-detail inbox-card__note" role="status">
                      Showing the last list. GitHub could not be reached.
                    </p>
                  ) : null}
                  {unseenOnly && githubUnseenCount === 0 ? (
                    <p className="oct-row-detail inbox-card__note" role="status">
                      Nothing unseen.
                    </p>
                  ) : null}
                  <ul className="page-list" onKeyDown={moveRowFocus}>
                    {github.page.items
                      .filter((item) => !unseenOnly || !seenKeys.has(assignedWorkSeenKey(item)))
                      .map((item) => {
                        const key = assignedWorkSeenKey(item);
                        const state = assignedWorkState(item);
                        const Icon =
                          item.category === "issue" ? Issue : pullRequestStateMark(state.tone).Icon;
                        return (
                          <li
                            className="surface-row inbox-row"
                            key={`${item.owner}/${item.name}#${item.number}`}
                          >
                            <a
                              className="inbox-view__row inbox-view__row--work work-list__row"
                              data-unseen={seenKeys.has(key) ? undefined : "true"}
                              href={item.url}
                              onClick={() => markSeen(key)}
                              rel="noreferrer"
                              target="_blank"
                            >
                              {seenKeys.has(key) ? null : <span className="sr-only">Unseen</span>}
                              <span
                                aria-label={state.label}
                                className="work-list__state"
                                data-forge-state={state.tone}
                                data-pr-state={state.tone}
                                data-state={state.tone}
                                role="img"
                              >
                                <Icon aria-hidden="true" size={16} />
                              </span>
                              <span aria-hidden="true" className="inbox-view__unseen" />
                              <span className="work-list__title">{item.title}</span>
                              <span className="work-list__meta">
                                <span className="work-list__meta-text">
                                  {assignedWorkMeta(item)}
                                </span>
                              </span>
                              <span className="work-list__number" data-forge-state={state.tone}>
                                #{item.number}
                              </span>
                            </a>
                          </li>
                        );
                      })}
                  </ul>
                </>
              )}
            </InboxCard>
          )}
          {loadLinear === undefined ? null : (
            <InboxCard
              actions={
                !filtersOpen || !("page" in linear) ? null : (
                  <InboxSeenFilter
                    label="Filter Linear issues"
                    onChange={setUnseenOnly}
                    total={linear.page.rows.length}
                    unseen={linearUnseen}
                    unseenOnly={unseenOnly}
                  />
                )
              }
              actionsId={filtersBarId("Linear")}
              label="Linear"
            >
              {linear.kind === "loading" ? (
                <InboxSkeletonRow label="Loading assigned issues…" />
              ) : linear.kind === "failed" ? (
                <OctantAlert className="inbox-card__note" tone="warning">
                  {linear.message}
                </OctantAlert>
              ) : linear.page.rows.length === 0 ? (
                <p className="oct-row-detail inbox-card__note" role="status">
                  No Linear issues are assigned to you.
                </p>
              ) : (
                <>
                  {linear.page.hasNextPage ? (
                    <p className="oct-row-detail inbox-card__note" role="status">
                      Showing the first {linear.page.rows.length} assigned issues.
                      {props.onOpenLinearIssues === undefined ? (
                        " Open Linear for the rest."
                      ) : (
                        <>
                          {" "}
                          {/* A link in the sentence's own line, not a 24px
                              button that set uneven gaps around it. */}
                          <OctantButton
                            className="inbox-card__inline-link"
                            onClick={props.onOpenLinearIssues}
                            type="button"
                            variant="link"
                          >
                            Open Linear
                          </OctantButton>{" "}
                          for the rest.
                        </>
                      )}
                    </p>
                  ) : null}
                  {unseenOnly && linearUnseen === 0 ? (
                    <p className="oct-row-detail inbox-card__note" role="status">
                      Nothing unseen.
                    </p>
                  ) : null}
                  <ul className="page-list" onKeyDown={moveRowFocus}>
                    {linear.page.rows
                      .filter((row) => !unseenOnly || !seenKeys.has(linearIssueSeenKey(row)))
                      .map((row) => {
                        const key = linearIssueSeenKey(row);
                        const state = assignedLinearIssueState(row);
                        const rowKey =
                          row.accountRef === undefined ? row.id : `${row.accountRef}:${row.id}`;
                        return (
                          <li className="surface-row inbox-row" key={rowKey}>
                            <a
                              className="inbox-view__row inbox-view__row--work work-list__row"
                              data-unseen={seenKeys.has(key) ? undefined : "true"}
                              href={row.url}
                              onClick={() => markSeen(key)}
                              rel="noreferrer"
                              target="_blank"
                            >
                              {seenKeys.has(key) ? null : <span className="sr-only">Unseen</span>}
                              <span
                                aria-hidden="true"
                                className="work-list__state"
                                data-forge-state={state}
                              >
                                <Issue aria-hidden="true" size={16} />
                              </span>
                              <span aria-hidden="true" className="inbox-view__unseen" />
                              <span className="work-list__title">{row.title}</span>
                              <span className="work-list__meta">
                                {row.workspaceLabel === undefined ? null : (
                                  <span className="work-list__meta-text">{row.workspaceLabel}</span>
                                )}
                                {/* The state's word in the Linear page's quiet chip;
                                    its colour is the glyph's alone. */}
                                <OctantStatusChip tone="neutral">{row.state.name}</OctantStatusChip>
                              </span>
                              <span className="work-list__number">{row.identifier}</span>
                            </a>
                          </li>
                        );
                      })}
                  </ul>
                </>
              )}
            </InboxCard>
          )}
        </div>
      </OctantTabs>
    </Surface>
  );
}

/** Up and Down move between an assigned list's rows, as in every list. */
function moveRowFocus(event: KeyboardEvent<HTMLUListElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(":scope > li > a")];
  const at = rows.indexOf(event.target as HTMLElement);
  const next = at < 0 ? undefined : rows[at + (event.key === "ArrowDown" ? 1 : -1)];
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

/**
 * A source still loading: one quiet row in the shape of a list row, so the card
 * keeps its height when the rows arrive. The words stay for assistive technology.
 */
function InboxSkeletonRow(props: { readonly label: string }) {
  return (
    <div className="inbox-card__note" role="status">
      <span className="sr-only">{props.label}</span>
      <span aria-hidden="true" className="skeleton inbox-card__skeleton" />
    </div>
  );
}

function unseenGithubSummary(
  page: GithubAssignedWorkPage,
  seen: ReadonlySet<string>,
): string | undefined {
  const unseen = page.items.filter((item) => !seen.has(assignedWorkSeenKey(item)));
  if (unseen.length === 0) return undefined;
  // GitHub's pull-request category includes authored work as well as assignments.
  const categories = [
    ["review-request", "review request"],
    ["issue", "assigned issue"],
    ["pull-request", "pull request update"],
  ] as const;
  const reasons = categories.flatMap(([category, label]) => {
    const count = unseen.filter((item) => item.category === category).length;
    return count === 0 ? [] : [`${count} ${label}${count === 1 ? "" : "s"}`];
  });
  return `${unseen.length} unseen · ${reasons.join(" · ")}`;
}

/**
 * A source's tab counts its unseen rows, as Needs you counts its own: a count
 * on one tab and a dot on the next read as two kinds of news.
 */
function InboxSourceTab(props: {
  readonly label: string;
  readonly count: number;
  readonly unseen: string | undefined;
}) {
  return (
    <OctantTooltip disabled={props.unseen === undefined} label={props.unseen}>
      <OctantTabsTab data-unseen={props.unseen !== undefined || undefined} value={props.label}>
        {props.label}{" "}
        <span aria-hidden="true" className="oct-meta">
          {props.count}
        </span>
        {props.unseen === undefined ? null : <span className="sr-only">{props.unseen}</span>}
      </OctantTabsTab>
    </OctantTooltip>
  );
}

/** GitHub's and Linear's filter: everything assigned, or only what is unseen. */
function InboxSeenFilter(props: {
  readonly label: string;
  readonly total: number;
  readonly unseen: number;
  readonly unseenOnly: boolean;
  readonly onChange: (unseenOnly: boolean) => void;
}) {
  return (
    <OctantToggleGroup<"all" | "unseen">
      aria-label={props.label}
      className="inbox-card__filters"
      onValueChange={(value) => {
        if (value[0] !== undefined) props.onChange(value[0] === "unseen");
      }}
      value={[props.unseenOnly ? "unseen" : "all"]}
    >
      <OctantToggleGroupItem value="all">
        All <span className="oct-meta">{props.total}</span>
      </OctantToggleGroupItem>
      <OctantToggleGroupItem value="unseen">
        Unseen <span className="oct-meta">{props.unseen}</span>
      </OctantToggleGroupItem>
    </OctantToggleGroup>
  );
}

function InboxCard(props: {
  readonly label: string;
  readonly actions?: ReactNode;
  /** The id of the row that holds the actions, which the Filter button names. */
  readonly actionsId?: string;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  return (
    // The rows are the focus stops: a panel in the tab order took the first
    // Tab itself and ringed the whole list.
    <OctantTabsPanel keepMounted={props.label === "Needs you"} tabIndex={-1} value={props.label}>
      <section aria-labelledby={headingId} className="inbox-card">
        <h2 className="sr-only" id={headingId}>
          {props.label}
        </h2>
        {props.actions ? (
          <div className="inbox-card__head" id={props.actionsId}>
            {props.actions}
          </div>
        ) : null}
        <div className="inbox-card__body">{props.children}</div>
      </section>
    </OctantTabsPanel>
  );
}

/**
 * The line beside the title: today's date in the person's locale, and how much
 * of what waits is urgent. No greeting by time of day, and no count of what
 * waits: Needs you carries that one. An empty page has no such line.
 */
export function inboxDateLine(urgent: number, now: number): string {
  const date = new Intl.DateTimeFormat(interfaceLocale, {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(now);
  return urgent === 0 ? date : `${date} · ${String(urgent)} urgent`;
}

/** The threads whose listed request is of one find-only kind. */
function threadsWith(
  rows: ReadonlyArray<PendingRequestRowEntry>,
  matches: (request: ThreadPendingRequest) => boolean,
): ReadonlySet<string> {
  return new Set(
    rows.filter((entry) => matches(entry.request)).map((entry) => inboxThreadKey(entry.request)),
  );
}
