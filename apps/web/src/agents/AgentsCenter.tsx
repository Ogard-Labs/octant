import { THREAD_WORKSPACE } from "@octant/contracts/thread-protocol";
import { THREAD_SCOPE_OPTIONS } from "../shell/threadScopeLabels";
import "../styles/agents-center.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type {
  AgentRunCenterSummary,
  AgentRunParentThreadId,
  CanvasId,
  ThreadRoute,
  ProjectId,
} from "@octant/contracts";
import { buildAgentRunForest, isAgentRunActiveStatus } from "@octant/domain";
import { RUN_STATUS_PRESENTATION } from "@octant/theme/work-presentation";
import {
  AgentRunClientFailure,
  type AgentRunClient,
} from "@octant/client-runtime/agent-run-client";
import type { AgentMessageClient } from "@octant/client-runtime/agent-message-client";
import { ActiveWorkView, type ActiveWorkViewProps } from "../activeWork/ActiveWorkView";
import { Bot, Ellipsis, Search, X } from "../ui/icons";
import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { modelNameIn, SubagentProviderMark, useSubagentProviders } from "./subagentProviders";
import { AgentMessagingFactsRow } from "./AgentMessagingFactsRow";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { ProjectNamed } from "../projects/ProjectMark";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import { PageSection } from "../surface/PageSection";
import { StatusMark } from "../ui/StatusMark";
import { Surface, SurfaceHeader, SurfaceTools } from "../surface/SurfaceHeader";
import { StateCell } from "../surface/SurfaceTableCells";
import { OctantButton, OctantIconButton, octantButtonClassName } from "../ui/base/OctantButton";
import { FilterMenu, FilterMenuGroup } from "../surface/FilterMenu";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  agentRunAcknowledgementLabel,
  agentRunAuthoritySummary,
  agentRunCenterThreadTarget,
  agentRunRecoveryLabel,
  agentRunRouteLabel,
  agentRunUsageQualityLabel,
  agentRunWaitingLine,
  agentRunWaitTakesResume,
  agentRunWorkspaceLabel,
  type AgentsCenterThreadTarget,
} from "./agentsCenterModel";
import { useAgentRunControlCommands } from "./useAgentRunControlCommands";
import {
  useAgentsCenterController,
  type AgentsCenterController,
  type AgentsListQuestion,
} from "./useAgentsCenterController";
import { runTimeCell, usageCell, usageWords } from "./agentsTable";
import { FollowUpControl } from "./FollowUpControl";
import { subagentRoleWord } from "./subagentStatus";
import { AgentsCenterGraph } from "./AgentsCenterGraph";

export interface AgentsCenterProps {
  readonly client: AgentRunClient;
  /** The host's agent-messaging bounds facts, when this host admits messaging. */
  readonly messagingClient?: AgentMessageClient;
  readonly onOpenThread?: (target: AgentsCenterThreadTarget & { readonly title: string }) => void;
  readonly onOpenCanvas?: (tab: {
    readonly mode: ThreadRoute;
    readonly title: string;
    readonly canvasId: CanvasId;
    readonly projectId: ProjectId;
  }) => void;
  /** Unused by the page: an empty Runs or Graph says when agents appear rather than offering Start a thread. */
  readonly onStartThread?: () => void;
  readonly narrow?: boolean;
  readonly projectNames?: ReadonlyMap<string, string>;
  readonly providerLabels?: ReadonlyMap<string, string>;
  /** The work on every computer this window reaches; the page opens on it when present. */
  readonly activeWork?: ActiveWorkViewProps;
}

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "history", label: "History" },
] as const;

const MODE_FILTERS = [
  { value: "all", label: "All threads" },
  ...THREAD_SCOPE_OPTIONS.map(({ id, label }) => ({ value: id, label })),
] as const;

type AgentsCenterView = "active" | "list" | "graph";

interface ViewChoice {
  readonly value: AgentsCenterView;
  readonly label: string;
  /** Said in a narrow window, where the three choices must fit beside the title. */
  readonly shortLabel?: string;
}

const RUN_VIEWS: ReadonlyArray<ViewChoice> = [
  { value: "list", label: "List" },
  { value: "graph", label: "Graph" },
];

const ACTIVE_WORK_VIEWS: ReadonlyArray<ViewChoice> = [
  { value: "active", label: "Active work", shortLabel: "Active" },
  { value: "list", label: "Runs" },
  { value: "graph", label: "Graph" },
];

export function AgentsCenter(props: AgentsCenterProps) {
  const controller = useAgentsCenterController({ client: props.client });
  const controls = useAgentRunControlCommands(props.client, controller.retryList);
  const selected = useMemo(
    () => controller.visibleItems.find((item) => String(item.runId) === controller.selectedId),
    [controller.selectedId, controller.visibleItems],
  );
  const detailOpen = controller.selectedId !== undefined;
  const hideListForNarrow = props.narrow === true && detailOpen;
  const [view, setView] = useState<AgentsCenterView>(
    props.activeWork === undefined ? "list" : "active",
  );
  // A narrow window keeps Graph: it scrolls in its pane, and a switch that
  // lost a choice at 900 wide gave no hint where it went.
  const showGraph = view === "graph";
  const [savingCanvas, setSavingCanvas] = useState(false);
  // Closing the details puts focus back on the run they were about, so the
  // keyboard goes on from where it was.
  const body = useRef<HTMLDivElement>(null);
  const closed = useRef<string>(undefined);
  const closeDetails = () => {
    closed.current = controller.selectedId;
    controller.select(undefined);
  };
  // Heard on the document: a click on the details' own words, or a filter menu
  // closed by a click, leaves focus on the page itself and not in this list.
  const closeOnEscape = useEffectEvent((event: KeyboardEvent) => {
    // A menu, a dialog or a field being written in has Escape first.
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const { target } = event;
    const list = body.current;
    if (!(target instanceof HTMLElement) || list === null || list.closest("[hidden]") !== null)
      return;
    // The page's search and Filter stand in its bar, outside this list.
    const page = list.closest(".surface") ?? list;
    if (target !== document.body && !page.contains(target)) return;
    if (isBeingWrittenIn(target)) return;
    event.preventDefault();
    closeDetails();
  });
  useEffect(() => {
    if (!detailOpen) return;
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [detailOpen]);
  useEffect(() => {
    const runId = closed.current;
    if (runId === undefined || controller.selectedId !== undefined) return;
    closed.current = undefined;
    const id = CSS.escape(runId);
    body.current
      ?.querySelector<HTMLElement>(`[data-agent-run-row="${id}"], [data-agent-run-card="${id}"]`)
      ?.focus();
  }, [controller.selectedId]);

  const saveGraphAsCanvas = useCallback(async () => {
    const parentThreadId = resolveSnapshotParentThreadId(
      controller.visibleItems,
      controller.selectedId,
    );
    if (parentThreadId === undefined) {
      controller.setNotice("Select a run first.");
      return;
    }
    setSavingCanvas(true);
    try {
      const result = await props.client.snapshotCanvas(parentThreadId);
      if (result.kind === "denied") {
        controller.setNotice(result.message);
        return;
      }
      controller.setNotice("Saved the graph as an artifact.");
      props.onOpenCanvas?.({
        mode: result.mode,
        title: result.title,
        canvasId: result.canvasId,
        projectId: result.projectId,
      });
    } catch (error) {
      controller.setNotice(
        error instanceof AgentRunClientFailure
          ? error.message
          : "This computer could not save this graph as an artifact.",
      );
    } finally {
      setSavingCanvas(false);
    }
  }, [controller, props]);

  return (
    <Surface
      ariaLabel="Agents"
      className={
        view !== "active" && detailOpen && props.narrow !== true
          ? "agents-center agents-center--split"
          : "agents-center"
      }
      // The graph and a run beside the list take the page's full width; the
      // list alone ends where every list does.
      measure={showGraph || (view !== "active" && detailOpen) ? "wide" : "list"}
      header={
        <SurfaceHeader
          title="Agents"
          {...(props.activeWork === undefined
            ? {}
            : {
                actions: (
                  <AgentsCenterViewToggle
                    narrow={props.narrow === true}
                    onViewChange={setView}
                    view={view}
                    views={ACTIVE_WORK_VIEWS}
                  />
                ),
              })}
        />
      }
      {...(view === "active" ||
      controller.list.status === "loading" ||
      controller.list.status === "unavailable"
        ? {}
        : { foot: "Agents of the threads open in this window." })}
    >
      {props.activeWork !== undefined && view === "active" ? (
        <ActiveWorkView {...props.activeWork} />
      ) : (
        renderRuns()
      )}
    </Surface>
  );

  function renderRuns() {
    return (
      <>
        {controller.notice === undefined ? null : (
          <div className="agents-center__notice" role="status">
            <span>{controller.notice}</span>
            <OctantButton onClick={controller.clearNotice} type="button" variant="ghost">
              Dismiss
            </OctantButton>
          </div>
        )}

        <div
          className="agents-center__body"
          data-detail-open={detailOpen ? "true" : "false"}
          data-narrow={props.narrow === true}
          ref={body}
        >
          {hideListForNarrow ? null : (
            <div className="agents-center__list-pane">
              {/* Search and filters appear once there is something to filter; a
                filter that is already on keeps its bar so it can be cleared. */}
              {controller.list.status === "ready" &&
              controller.list.items.length === 0 &&
              narrowedBy(controller) === "everything" ? null : (
                <AgentsCenterToolbar
                  controller={controller}
                  savingCanvas={savingCanvas}
                  {...(props.activeWork !== undefined ? {} : { onViewChange: setView, view })}
                  {...(showGraph && controller.visibleItems.length > 0
                    ? { onSaveCanvas: () => void saveGraphAsCanvas() }
                    : {})}
                />
              )}
              {showGraph &&
              controller.list.status !== "loading" &&
              controller.list.status !== "unavailable" &&
              controller.visibleItems.length > 0 ? (
                <AgentsCenterGraph
                  items={controller.visibleItems}
                  onSelect={(runId) => controller.select(runId)}
                  providerLabels={props.providerLabels ?? new Map()}
                  refreshing={controller.list.status === "refreshing"}
                  {...(controller.selectedId === undefined
                    ? {}
                    : { selectedId: controller.selectedId })}
                  {...(props.onOpenThread === undefined
                    ? {}
                    : { onOpenThread: props.onOpenThread })}
                />
              ) : (
                <AgentsCenterListBody
                  controller={controller}
                  controls={controls}
                  graph={showGraph}
                  onOpenThread={props.onOpenThread}
                  projectNames={props.projectNames ?? new Map()}
                  providerLabels={props.providerLabels ?? new Map()}
                  onSelect={(runId) => controller.select(runId)}
                />
              )}
              {props.messagingClient === undefined ? null : (
                <AgentMessagingFactsRow client={props.messagingClient} />
              )}
            </div>
          )}

          {selected === undefined ? null : (
            <div className="agents-center__detail-pane">
              <AgentsCenterDetail
                // A different run is a different pane: without the key, a Stop
                // question asked of one run carried over to the next and its
                // answer cancelled the newly selected run.
                key={String(selected.runId)}
                controls={controls}
                controller={controller}
                narrow={props.narrow === true}
                onBack={closeDetails}
                onOpenThread={props.onOpenThread}
                projectNames={props.projectNames ?? new Map()}
                providerLabels={props.providerLabels ?? new Map()}
                summary={selected}
              />
            </div>
          )}
        </div>
      </>
    );
  }
}

/** A field with words in it keeps them: Escape there is not about the page. */
function isBeingWrittenIn(target: HTMLElement): boolean {
  return (
    (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
    target.value !== ""
  );
}

/** What a refused action says, under the name of the run it was about. */
function agentRunNotice(summary: AgentRunCenterSummary, message: string): string {
  return `${summary.task.split("\n")[0] ?? summary.task}: ${message}`;
}

function needsAcknowledgement(summary: AgentRunCenterSummary): boolean {
  return summary.resultAcknowledgement.required && !summary.resultAcknowledgement.acknowledged;
}

function AgentsCenterToolbar(props: {
  readonly controller: AgentsCenterController;
  readonly view?: AgentsCenterView;
  readonly onViewChange?: (view: AgentsCenterView) => void;
  readonly onSaveCanvas?: () => void;
  readonly savingCanvas?: boolean;
}) {
  const { controller } = props;
  const filterCount =
    (controller.statusFilter === "all" ? 0 : 1) + (controller.modeFilter === "all" ? 0 : 1);
  const resetFilters = () => {
    controller.setStatusFilter("all");
    controller.setModeFilter("all");
  };
  return (
    <SurfaceTools label="Agents controls">
      <label className="surface-toolbar__search agents-center__search">
        <span className="sr-only">Search agent runs</span>
        <Search aria-hidden="true" size={16} />
        <OctantInput
          onChange={(event) => controller.setSearch(event.target.value)}
          placeholder="Search tasks, roles, threads"
          type="search"
          value={controller.search}
        />
      </label>
      <FilterMenu count={filterCount} onReset={resetFilters}>
        <FilterMenuGroup<(typeof STATUS_FILTERS)[number]["value"]>
          label="Status"
          onChange={controller.setStatusFilter}
          options={STATUS_FILTERS}
          value={controller.statusFilter}
        />
        <FilterMenuGroup<(typeof MODE_FILTERS)[number]["value"]>
          label="Threads"
          onChange={controller.setModeFilter}
          options={MODE_FILTERS}
          separated
          value={controller.modeFilter}
        />
      </FilterMenu>
      {props.view === undefined || props.onViewChange === undefined ? null : (
        <AgentsCenterViewToggle
          onViewChange={props.onViewChange}
          view={props.view}
          views={RUN_VIEWS}
        />
      )}
      {props.onSaveCanvas === undefined ? null : (
        <OctantMenuRoot>
          <OctantMenuTrigger
            aria-label="More actions"
            className={octantButtonClassName({ variant: "ghost", size: "icon" })}
          >
            <Ellipsis aria-hidden="true" size={16} />
          </OctantMenuTrigger>
          <OctantMenuPortal>
            <OctantMenuPositioner align="end" className="outline-none window-no-drag">
              <OctantMenuPopup aria-label="More actions" className="min-w-[12rem]">
                <OctantMenuItem disabled={props.savingCanvas === true} onClick={props.onSaveCanvas}>
                  Save as artifact
                </OctantMenuItem>
              </OctantMenuPopup>
            </OctantMenuPositioner>
          </OctantMenuPortal>
        </OctantMenuRoot>
      )}
    </SurfaceTools>
  );
}

function AgentsCenterViewToggle(props: {
  readonly narrow?: boolean;
  readonly view: AgentsCenterView;
  readonly views: ReadonlyArray<ViewChoice>;
  readonly onViewChange: (view: AgentsCenterView) => void;
}) {
  return (
    <OctantToggleGroup<AgentsCenterView>
      aria-label="View"
      className="agents-center__filters segmented"
      onValueChange={(value) => {
        const selected = value[0];
        if (selected !== undefined) props.onViewChange(selected);
      }}
      value={[props.view]}
    >
      {props.views.map((filter) => (
        <OctantToggleGroupItem
          {...(props.narrow === true && filter.shortLabel !== undefined
            ? { "aria-label": filter.label }
            : {})}
          className="agents-center__filter segment"
          key={filter.value}
          value={filter.value}
        >
          {props.narrow === true ? (filter.shortLabel ?? filter.label) : filter.label}
        </OctantToggleGroupItem>
      ))}
    </OctantToggleGroup>
  );
}

/**
 * What narrows the rows on screen: the controls as they stand now, or else the
 * question the rows still answer. An emptied search over an answer with no
 * rows stays a search with no match until the whole list is back.
 */
function narrowedBy(controller: AgentsCenterController): AgentsListQuestion {
  if (
    controller.statusFilter !== "all" ||
    controller.modeFilter !== "all" ||
    controller.projectId !== undefined ||
    controller.providerInstanceId !== undefined ||
    controller.parentThreadId !== undefined
  ) {
    return "filters";
  }
  return controller.search.trim() === "" ? controller.listAnswers : "search";
}

function AgentsCenterListBody(props: {
  readonly controller: AgentsCenterController;
  readonly controls: ReturnType<typeof useAgentRunControlCommands>;
  /** The Graph tab is showing, so an empty page says what the graph would draw. */
  readonly graph?: boolean;
  readonly onOpenThread?: AgentsCenterProps["onOpenThread"];
  readonly projectNames: ReadonlyMap<string, string>;
  readonly providerLabels: ReadonlyMap<string, string>;
  readonly onSelect: (runId: string) => void;
}) {
  const { controller } = props;
  // One clock per answer from the host, so a table of rows does not each read
  // its own and drift apart by a few milliseconds.
  const now = useMemo(() => new Date().toISOString(), [controller.visibleItems]);
  if (controller.list.status === "loading") {
    return <OctantEmpty state="loading" title="Loading agents" />;
  }
  if (controller.list.status === "unavailable") {
    return (
      <OctantEmpty
        action={{ label: "Retry", onClick: controller.retryList }}
        message={controller.list.message}
        role="alert"
        state="disconnected"
        title="Agents are unavailable"
      />
    );
  }
  if (controller.visibleItems.length === 0) {
    const narrowed = narrowedBy(controller);
    // A search or filter with no match says so in one line where the rows
    // were, with the one way back as a link, as every no-match does; the
    // toolbar above stays where it stands.
    if (narrowed !== "everything") {
      return (
        <div className="surface-page-empty">
          <OctantEmpty
            action={
              <OctantButton
                onClick={() => {
                  controller.setStatusFilter("all");
                  controller.setModeFilter("all");
                  controller.setSearch("");
                  controller.setProjectId(undefined);
                  controller.setProviderInstanceId(undefined);
                  controller.setParentThreadId(undefined);
                }}
                type="button"
                variant="link"
              >
                {narrowed === "search" ? "Clear search" : "Clear filters"}
              </OctantButton>
            }
            layout="line"
            title="No agent runs match."
          />
        </div>
      );
    }
    return (
      <div className="surface-page-empty">
        <OctantEmpty
          layout="line"
          icon={<Bot size={24} />}
          title={props.graph === true ? "No agents to draw yet" : "No agent runs yet"}
        />
      </div>
    );
  }
  // What is under way leads, then what waits; what has ended is read after them.
  const live = controller.visibleItems.filter(
    (item) => isAgentRunActiveStatus(item.lifecycleStatus) && item.lifecycleStatus !== "waiting",
  );
  const waiting = controller.visibleItems.filter((item) => item.lifecycleStatus === "waiting");
  const ended = controller.visibleItems.filter(
    (item) => !isAgentRunActiveStatus(item.lifecycleStatus),
  );
  const refreshing = controller.list.status === "refreshing";
  // One row with the button keeps its place on them all, so the columns stand.
  const acknowledges = controller.visibleItems.some(needsAcknowledgement);
  return (
    <div className="agents-runs">
      {[
        { label: "Working", runs: live },
        { label: "Waiting", runs: waiting },
        { label: "Ended", runs: ended },
      ]
        .filter(({ runs }) => runs.length > 0)
        .map(({ label, runs }) => (
          <PageSection count={runs.length} key={label} label={label}>
            <ul
              aria-busy={refreshing}
              aria-label={`${label} agent runs`}
              className="page-list agents-center__rows"
              data-refreshing={refreshing ? "true" : undefined}
            >
              {runs.map((summary) => (
                <AgentRunRow
                  {...props}
                  acknowledges={acknowledges}
                  key={String(summary.runId)}
                  now={now}
                  summary={summary}
                />
              ))}
            </ul>
          </PageSection>
        ))}
    </div>
  );
}

/**
 * One run: its task over the thread it helps and the model it ran on, then its
 * state and how long it has worked, or how long ago it started once it ended.
 * What a provider did not report is left out: a column of dashes said nothing
 * on every row.
 */
function AgentRunRow(props: {
  readonly summary: AgentRunCenterSummary;
  /** Some row on the page offers Acknowledge, so every row keeps its place. */
  readonly acknowledges: boolean;
  readonly controller: AgentsCenterController;
  readonly controls: ReturnType<typeof useAgentRunControlCommands>;
  readonly now: string;
  readonly onOpenThread?: AgentsCenterProps["onOpenThread"];
  readonly projectNames: ReadonlyMap<string, string>;
  readonly providerLabels: ReadonlyMap<string, string>;
  readonly onSelect: (runId: string) => void;
}) {
  const { controller, now, summary } = props;
  const rowId = useId();
  const unacknowledged = needsAcknowledgement(summary);
  const project = agentRunProject(summary, props.projectNames);
  const usage = usageCell(summary);
  const runTime = runTimeCell(summary, now);
  const selected = controller.selectedId === String(summary.runId);
  const state = RUN_STATUS_PRESENTATION[summary.lifecycleStatus];
  return (
    <li data-selected={selected ? "true" : undefined}>
      <div className="page-row">
        <OctantButton
          // Named for the task alone; where it ran, its state and its figures
          // are the description, so a screen reader hears the name first.
          aria-current={selected ? "true" : undefined}
          aria-describedby={`${rowId}-where ${rowId}-state ${rowId}-time`}
          aria-label={summary.task}
          className="page-row__open"
          data-agent-run-row={String(summary.runId)}
          onClick={() => props.onSelect(String(summary.runId))}
          type="button"
          variant="bare"
        >
          <StatusMark state={state} />
          <span className="page-row__title">
            <span className="page-row__name" title={summary.task}>
              {summary.task}
            </span>
            <span className="page-row__line oct-meta" id={`${rowId}-where`}>
              {`${summary.parentThreadTitle} · `}
              <span className="agents-center-row__provider">
                <RanOn providerLabels={props.providerLabels} route={summary.route} />
              </span>
              {usage.primary === "" ? null : ` · ${usageWords(usage)}`}
              {unacknowledged ? " · Needs acknowledgement" : null}
            </span>
          </span>
          {project.projectId === undefined ? null : (
            <span className="page-row__meta page-row__meta--project">
              <ProjectNamed {...project} />
            </span>
          )}
          <span className="page-row__meta page-row__meta--state" id={`${rowId}-state`}>
            <span className="state-word" data-tone={state.tone}>
              {state.label}
            </span>
          </span>
          <time
            className="page-row__age"
            dateTime={summary.createdAt}
            id={`${rowId}-time`}
            title={`Started ${absoluteTimeFormatter.format(new Date(summary.createdAt))}`}
          >
            {runTime === "" ? threadRowShortAge(summary.createdAt, Date.parse(now)) : runTime}
          </time>
        </OctantButton>
        {props.onOpenThread === undefined ? null : (
          <span className="page-row__actions page-row__actions--quiet">
            <OctantButton
              onClick={() =>
                props.onOpenThread?.({
                  ...agentRunCenterThreadTarget(summary),
                  title: summary.parentThreadTitle,
                })
              }
              size="sm"
              type="button"
              variant="secondary"
            >
              Open thread
            </OctantButton>
          </span>
        )}
        {unacknowledged ? (
          <span className="page-row__actions agents-center-row__action">
            <OctantButton
              onClick={() =>
                void props.controls
                  .acknowledge({ runId: String(summary.runId), version: summary.version })
                  .then((message) => {
                    if (message !== undefined) {
                      controller.setNotice(agentRunNotice(summary, message));
                    }
                  })
              }
              size="sm"
              type="button"
              variant="secondary"
            >
              Acknowledge
            </OctantButton>
          </span>
        ) : props.acknowledges ? (
          <span aria-hidden="true" className="page-row__actions agents-center-row__action" />
        ) : null}
      </div>
    </li>
  );
}

interface AgentRunProject {
  readonly projectId?: string;
  readonly name: string;
}

function agentRunProject(
  run: Pick<AgentRunCenterSummary, "projectId">,
  names: ReadonlyMap<string, string>,
): AgentRunProject {
  if (run.projectId === undefined) return { name: "No Project" };
  const projectId = String(run.projectId);
  return { projectId, name: names.get(projectId) ?? "Project" };
}

function AgentsCenterDetail(props: {
  readonly summary: AgentRunCenterSummary;
  readonly controller: AgentsCenterController;
  readonly controls: ReturnType<typeof useAgentRunControlCommands>;
  readonly narrow: boolean;
  readonly onBack: () => void;
  readonly onOpenThread?: AgentsCenterProps["onOpenThread"];
  readonly projectNames: ReadonlyMap<string, string>;
  readonly providerLabels: ReadonlyMap<string, string>;
}) {
  const providers = useSubagentProviders();
  const steerId = useId();
  const [steerMessage, setSteerMessage] = useState("");
  const [confirmingStop, setConfirmingStop] = useState(false);
  const { lifecycleStatus } = props.summary;
  // The server refuses most of these anyway; offering every control on every
  // run asked the reader to discover which ones apply by failing.
  const stoppable = isAgentRunActiveStatus(lifecycleStatus);
  const canRetry = lifecycleStatus === "failed" || lifecycleStatus === "interrupted";
  const canResume =
    agentRunWaitTakesResume(props.summary) ||
    (lifecycleStatus === "interrupted" &&
      props.summary.recoveryReason !== "restart-without-resumable-execution");
  const recovery =
    agentRunWaitingLine(props.summary) ?? agentRunRecoveryLabel(props.summary.recoveryReason);
  // A run held before it starts has no session, so a note would reach nobody.
  const canSteer =
    lifecycleStatus === "running" ||
    (lifecycleStatus === "waiting" && props.summary.heldBeforeStart !== true);
  const acknowledgement = agentRunAcknowledgementLabel(props.summary.resultAcknowledgement);
  // How the usage was measured is worth a word only where the figure may be off.
  const usageNote =
    props.summary.usageQuality === "estimated" || props.summary.usageQuality === "stale"
      ? agentRunUsageQualityLabel(props.summary.usageQuality)
      : undefined;
  const refused = (message: string) =>
    props.controller.setNotice(agentRunNotice(props.summary, message));
  return (
    <section aria-label="Agent run details" className="agents-center-detail">
      <header className="agents-center-detail__header">
        <h2 className="agents-center-detail__title oct-subject-title">{props.summary.task}</h2>
        {props.narrow ? (
          <OctantButton onClick={props.onBack} type="button" variant="secondary">
            Back to list
          </OctantButton>
        ) : (
          <OctantIconButton label="Close details" onClick={props.onBack} variant="ghost">
            <X aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
      </header>

      <p className="agents-center-detail__state">
        <StateCell state={RUN_STATUS_PRESENTATION[props.summary.lifecycleStatus]} />
        {acknowledgement === undefined ? null : <span>{acknowledgement}</span>}
        {usageNote === undefined ? null : <span>{usageNote}</span>}
      </p>
      {recovery === undefined ? null : (
        <p className="agents-center-detail__recovery" role="status">
          {recovery}
        </p>
      )}

      <div className="agents-center-detail__actions">
        {props.onOpenThread === undefined ? null : (
          <OctantButton
            onClick={() =>
              props.onOpenThread?.({
                ...agentRunCenterThreadTarget(props.summary),
                title: props.summary.parentThreadTitle,
              })
            }
            type="button"
            variant="secondary"
          >
            Open thread
          </OctantButton>
        )}
        {stoppable ? (
          <OctantButton onClick={() => setConfirmingStop(true)} type="button" variant="secondary">
            Stop run…
          </OctantButton>
        ) : null}
        {canRetry ? (
          <OctantButton
            onClick={() =>
              void props.controls
                .retry({ runId: String(props.summary.runId), version: props.summary.version })
                .then((message) => {
                  if (message !== undefined) refused(message);
                })
            }
            type="button"
            variant="secondary"
          >
            Retry
          </OctantButton>
        ) : null}
        {lifecycleStatus === "completed" && props.summary.executionKind === "octant-managed" ? (
          <FollowUpControl
            onFollowUp={(message) =>
              props.controls.resume({
                runId: String(props.summary.runId),
                version: props.summary.version,
                message,
              })
            }
          />
        ) : null}
        {canResume ? (
          <OctantButton
            onClick={() =>
              void props.controls
                .resume({ runId: String(props.summary.runId), version: props.summary.version })
                .then((message) => {
                  if (message !== undefined) refused(message);
                })
            }
            type="button"
            variant="secondary"
          >
            Resume
          </OctantButton>
        ) : null}
        {props.summary.resultAcknowledgement.required &&
        !props.summary.resultAcknowledgement.acknowledged ? (
          <OctantButton
            onClick={() =>
              void props.controls
                .acknowledge({
                  runId: String(props.summary.runId),
                  version: props.summary.version,
                })
                .then((message) => {
                  if (message !== undefined) refused(message);
                })
            }
            type="button"
            variant="secondary"
          >
            Acknowledge
          </OctantButton>
        ) : null}
      </div>

      <OctantDialogPresence>
        {confirmingStop && stoppable ? (
          <OctantConfirmDialog
            confirmLabel="Stop run"
            destructive
            onCancel={() => setConfirmingStop(false)}
            onConfirm={() => {
              setConfirmingStop(false);
              void props.controls.cancel({ runId: String(props.summary.runId) }).then((message) => {
                if (message !== undefined) refused(message);
              });
            }}
            title={`Stop “${props.summary.task}”?`}
          >
            This run and any agents it started stop where they are. Work they have not reported yet
            is lost, and a stopped run cannot be resumed.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>

      {canSteer ? (
        <form
          className="agents-center-detail__steer"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = steerMessage.trim();
            if (trimmed === "") return;
            void props.controls
              .steer({
                runId: String(props.summary.runId),
                version: props.summary.version,
                message: trimmed,
              })
              .then((message) => {
                if (message !== undefined) refused(message);
                else setSteerMessage("");
              });
          }}
        >
          <label htmlFor={steerId}>Send it a note</label>
          <p className="oct-meta" id={`${steerId}-hint`}>
            It reads the note at its next step.
          </p>
          <div className="agents-center-detail__note">
            <OctantInput
              aria-describedby={`${steerId}-hint`}
              id={steerId}
              onChange={(event) => setSteerMessage(event.target.value)}
              value={steerMessage}
            />
            <OctantButton disabled={steerMessage.trim() === ""} type="submit" variant="secondary">
              Send note
            </OctantButton>
          </div>
        </form>
      ) : null}

      <dl className="agents-center-detail__facts">
        <div>
          <dt>Thread</dt>
          <dd>{props.summary.parentThreadTitle}</dd>
        </div>
        <div>
          <dt>Project</dt>
          <dd>
            <ProjectNamed {...agentRunProject(props.summary, props.projectNames)} />
          </dd>
        </div>
        <div>
          <dt>Model</dt>
          <dd>
            {props.providerLabels.get(String(props.summary.route.requestedProviderInstanceId)) ??
              String(props.summary.route.requestedProviderInstanceId)}{" "}
            · {agentRunRouteLabel(props.summary, modelNameIn(providers))}
          </dd>
        </div>
        <div>
          <dt>Workspace</dt>
          <dd>
            {agentRunWorkspaceLabel(props.summary.workspaceKind)}
            {props.summary.workspaceKind !== THREAD_WORKSPACE.checkout ? null : props.summary
                .source === undefined ? (
              <p>Committed revision</p>
            ) : (
              <p>
                Current edits snapshot <code>{props.summary.source.id}</code>
                <br />
                Base <code>{props.summary.source.baseRevision.slice(0, 12)}</code> ·{" "}
                {props.summary.source.files.length} changed files
              </p>
            )}
          </dd>
        </div>
        <div>
          <dt>Authority</dt>
          <dd>{agentRunAuthoritySummary(props.summary.authority)}</dd>
        </div>
        <div>
          <dt>Role</dt>
          <dd>{subagentRoleWord(props.summary.role)}</dd>
        </div>
      </dl>
    </section>
  );
}

function resolveSnapshotParentThreadId(
  items: ReadonlyArray<AgentRunCenterSummary>,
  selectedId: string | undefined,
): AgentRunParentThreadId | undefined {
  const selected = items.find((item) => String(item.runId) === selectedId);
  if (selected !== undefined) return selected.parentThreadId;
  const forest = buildAgentRunForest(items);
  if (forest.threads.length !== 1) return undefined;
  return forest.threads[0]?.roots[0]?.summary.parentThreadId;
}

/**
 * What a run ran on: the provider's mark and name and the model, from the
 * route the host executed. A run the host sent somewhere other than where it
 * was asked says so, since the row is where a person looks to see what a run
 * cost them and a silent change of provider reads as the request honoured.
 * An unknown provider names no provider: only the model.
 */
function RanOn(props: {
  readonly providerLabels: ReadonlyMap<string, string>;
  readonly route: {
    readonly executionProviderInstanceId: unknown;
    readonly executionModelId: unknown;
    readonly requestedProviderInstanceId: unknown;
    readonly requestedModelId: unknown;
  };
}) {
  const providers = useSubagentProviders();
  const ranInstance = String(props.route.executionProviderInstanceId);
  const ranModel = String(props.route.executionModelId);
  const askedInstance = String(props.route.requestedProviderInstanceId);
  const askedModel = String(props.route.requestedModelId);
  const modelName = (instance: string, model: string) =>
    providers?.get(instance)?.models?.get(model) ?? model;
  const label = props.providerLabels.get(ranInstance);
  const ranOn = [label, modelName(ranInstance, ranModel)].filter(
    (part): part is string => part !== undefined,
  );
  const rerouted = askedInstance !== ranInstance || askedModel !== ranModel;
  const asked = [props.providerLabels.get(askedInstance), modelName(askedInstance, askedModel)]
    .filter((part): part is string => part !== undefined)
    .join(" · ");
  return (
    <>
      <SubagentProviderMark
        driverKind={providers?.get(ranInstance)?.driverKind}
        providerName={label ?? ranInstance}
        size={12}
      />
      {ranOn.join(" · ")}
      {rerouted ? ` (asked for ${asked})` : null}
    </>
  );
}
