import "../styles/surface-table.css";
import "../styles/agents-center.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type {
  AgentRunCenterSummary,
  AgentRunParentThreadId,
  CanvasId,
  OctantMode,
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
import { Bot, Ellipsis, Search } from "../ui/icons";
import { useCallback, useId, useMemo, useState } from "react";
import { SubagentProviderMark, useSubagentProviders } from "./subagentProviders";
import { AgentMessagingFactsRow } from "./AgentMessagingFactsRow";
import { InfoTip } from "../shell/PaneBar";
import { ProjectNamed } from "../projects/ProjectMark";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { FilterMenu, FilterMenuGroup } from "../surface/FilterMenu";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  agentRunAcknowledgementLabel,
  agentRunAuthoritySummary,
  agentRunCenterThreadTarget,
  agentRunModeLabel,
  agentRunRecoveryLabel,
  agentRunRouteLabel,
  agentRunUsageQualityLabel,
  agentRunWorkspaceLabel,
  type AgentsCenterThreadTarget,
} from "./agentsCenterModel";
import { useAgentRunControlCommands } from "./useAgentRunControlCommands";
import {
  useAgentsCenterController,
  type AgentsCenterController,
  type AgentsListQuestion,
} from "./useAgentsCenterController";
import { runTimeCell, startedCell, usageCell } from "./agentsTable";
import { FollowUpControl } from "./FollowUpControl";
import { AgentsCenterGraph } from "./AgentsCenterGraph";

export interface AgentsCenterProps {
  readonly client: AgentRunClient;
  /** The host's agent-messaging bounds facts, when this host admits messaging. */
  readonly messagingClient?: AgentMessageClient;
  readonly onOpenThread?: (target: AgentsCenterThreadTarget & { readonly title: string }) => void;
  readonly onOpenCanvas?: (tab: {
    readonly mode: OctantMode;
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
  { value: "all", label: "All modes" },
  { value: "chat", label: "Chat" },
  { value: "work", label: "Work" },
  { value: "code", label: "Code" },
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
      controller.setNotice("Saved the graph as a Canvas.");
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
          : "This computer could not save this graph as a Canvas.",
      );
    } finally {
      setSavingCanvas(false);
    }
  }, [controller, props]);

  return (
    <Surface
      ariaLabel="Agents"
      className="agents-center"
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
        {props.messagingClient === undefined ? null : (
          <AgentMessagingFactsRow client={props.messagingClient} />
        )}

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
            </div>
          )}

          {selected === undefined ? null : (
            <div className="agents-center__detail-pane">
              <AgentsCenterDetail
                // A different run is a different pane: without the key, a Stop
                // confirmation raised for one run carried over to the next and
                // its handler cancelled the newly selected run.
                key={String(selected.runId)}
                controls={controls}
                controller={controller}
                narrow={props.narrow === true}
                onBack={() => controller.select(undefined)}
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
    <div
      aria-label="Agents controls"
      className="surface-toolbar surface-toolbar--table"
      role="group"
    >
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
          label="Mode"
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
                  Save as Canvas
                </OctantMenuItem>
              </OctantMenuPopup>
            </OctantMenuPositioner>
          </OctantMenuPortal>
        </OctantMenuRoot>
      )}
    </div>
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
  const contextId = useId();
  // One clock per answer from the host, so a table of rows does not each read
  // its own and drift apart by a few milliseconds.
  const now = useMemo(() => new Date().toISOString(), [controller.visibleItems]);
  if (controller.list.status === "loading") {
    return <OctantEmpty eyebrow="Agents" state="loading" title="Loading agents" />;
  }
  if (controller.list.status === "unavailable") {
    return (
      <OctantEmpty
        action={{ label: "Retry", onClick: controller.retryList }}
        eyebrow="Agents"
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
          detail={
            props.graph === true
              ? "The graph draws each agent under the thread that started it."
              : "Agents appear here when a thread hands off part of its work."
          }
          icon={<Bot size={20} />}
          title={props.graph === true ? "No agents to draw yet" : "No agent runs yet"}
        />
      </div>
    );
  }
  const contextOf = (item: AgentRunCenterSummary) => ({
    mode: agentRunModeLabel(item.mode),
    project: agentRunProject(item, props.projectNames),
  });
  // While a filter refreshes, the rows can still belong to the previous query.
  const [first] = controller.visibleItems;
  const sharedContext =
    first !== undefined &&
    controller.visibleItems.length > 1 &&
    controller.visibleItems.every(
      (item) => item.mode === first.mode && item.projectId === first.projectId,
    )
      ? contextOf(first)
      : undefined;
  const contextDescription = sharedContext === undefined ? "" : ` ${contextId}`;
  return (
    <div className="agents-table">
      <div className="surface-table__head agents-table__head">
        <span className="agents-table__agent">
          Agent
          {sharedContext === undefined ? null : (
            <span id={contextId} title={`${sharedContext.mode} · ${sharedContext.project.name}`}>
              {`${sharedContext.mode} · `}
              <ProjectNamed {...sharedContext.project} />
            </span>
          )}
        </span>
        <span>Status</span>
        <span>Started</span>
        <span>Run time</span>
        <span className="agents-table__usage">
          Usage
          <InfoTip text="A dash means usage is unavailable. Zero means the provider reported zero tokens." />
        </span>
        <span />
      </div>
      <ul
        aria-busy={controller.list.status === "refreshing"}
        aria-label="Agent runs"
        className="surface-table__rows agents-center__rows"
        data-refreshing={controller.list.status === "refreshing" ? "true" : undefined}
      >
        {controller.visibleItems.map((summary) => {
          const rowId = `agents-row-${String(summary.runId)}`;
          const needsAcknowledgement =
            summary.resultAcknowledgement.required && !summary.resultAcknowledgement.acknowledged;
          const context = contextOf(summary);
          const usage = usageCell(summary);
          const runTime = runTimeCell(summary, now);
          const selected = controller.selectedId === String(summary.runId);
          return (
            <li
              className="surface-table__row agents-center-row"
              data-selected={selected ? "true" : undefined}
              key={String(summary.runId)}
            >
              <OctantButton
                // Named for the task alone; where it ran, its state and its
                // figures are the description, so a screen reader hears the
                // name first and the rest after.
                aria-current={selected ? "true" : undefined}
                aria-describedby={`${rowId}-where${contextDescription} ${rowId}-state ${rowId}-started ${rowId}-time ${rowId}-usage`}
                aria-label={summary.task}
                className="surface-table__open surface-table__open--cells surface-table__open--top agents-center-row__open"
                data-agent-run-row={String(summary.runId)}
                onClick={() => props.onSelect(String(summary.runId))}
                type="button"
                variant="bare"
              >
                <span className="agents-center-row__agent">
                  <span className="oct-row-label surface-table__label">{summary.task}</span>
                  <span className="oct-meta surface-table__meta" id={`${rowId}-where`}>
                    {`${summary.parentThreadTitle} · `}
                    {sharedContext !== undefined ? null : (
                      <>
                        {`${context.mode} · `}
                        <ProjectNamed {...context.project} />
                        {" · "}
                      </>
                    )}
                    <span className="agents-center-row__provider">
                      <RanOn providerLabels={props.providerLabels} route={summary.route} />
                    </span>
                  </span>
                </span>
                <span className="agents-center-row__status" id={`${rowId}-state`}>
                  <OctantStatusChip
                    className="agents-center-row__state"
                    data-lifecycle={summary.lifecycleStatus}
                    glyph={RUN_STATUS_PRESENTATION[summary.lifecycleStatus].glyph}
                    tone={RUN_STATUS_PRESENTATION[summary.lifecycleStatus].tone}
                  >
                    {RUN_STATUS_PRESENTATION[summary.lifecycleStatus].label}
                  </OctantStatusChip>
                  <span className="agents-center-row__quiet">
                    {needsAcknowledgement ? "Needs acknowledgement" : ""}
                  </span>
                </span>
                <span className="agents-center-row__figure" id={`${rowId}-started`}>
                  {startedCell(summary.createdAt, now)}
                </span>
                <span className="agents-center-row__figure" id={`${rowId}-time`}>
                  {runTime === "" ? <EmptyFigure spoken="No run time" /> : runTime}
                </span>
                <span className="agents-center-row__figure" id={`${rowId}-usage`}>
                  {usage.primary === "" ? (
                    <EmptyFigure spoken="No usage reported" />
                  ) : (
                    <>
                      <span>{usage.primary}</span>
                      <span className="agents-center-row__quiet">{usage.secondary}</span>
                    </>
                  )}
                </span>
              </OctantButton>
              <span className="agents-center-row__actions">
                <OctantButton
                  className="agents-center-row__open-thread"
                  onClick={() => {
                    const target = agentRunCenterThreadTarget(summary);
                    props.onOpenThread?.({
                      ...target,
                      title: summary.parentThreadTitle,
                    });
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Open thread
                </OctantButton>
                {needsAcknowledgement ? (
                  <OctantButton
                    onClick={() =>
                      void props.controls
                        .acknowledge({ runId: String(summary.runId), version: summary.version })
                        .then((message) => {
                          if (message !== undefined) controller.setNotice(message);
                        })
                    }
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Acknowledge
                  </OctantButton>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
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

/**
 * A cell with nothing to report: a dash in the meta ink, so the column reads
 * as answered. Blank cells left two of five columns empty on most rows and
 * the table looked unfinished (maintainer request, 2026-11-29).
 */
function EmptyFigure(props: { readonly spoken: string }) {
  return (
    <>
      <span aria-hidden="true" className="agents-center-row__quiet">
        —
      </span>
      <span className="sr-only">{props.spoken}</span>
    </>
  );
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
  const steerId = useId();
  const [steerMessage, setSteerMessage] = useState("");
  const [confirmingStop, setConfirmingStop] = useState(false);
  const { lifecycleStatus } = props.summary;
  // The server refuses most of these anyway; offering every control on every
  // run asked the reader to discover which ones apply by failing.
  const stoppable = isAgentRunActiveStatus(lifecycleStatus);
  const canRetry = lifecycleStatus === "failed" || lifecycleStatus === "interrupted";
  const canResume =
    lifecycleStatus === "waiting" ||
    (lifecycleStatus === "interrupted" &&
      props.summary.recoveryReason !== "restart-without-resumable-execution");
  const recovery = agentRunRecoveryLabel(props.summary.recoveryReason);
  return (
    <section aria-label="Agent run details" className="agents-center-detail">
      <header className="agents-center-detail__header">
        <h3 className="agents-center-detail__title">{props.summary.task}</h3>
        <OctantButton
          onClick={props.onBack}
          type="button"
          variant={props.narrow ? "secondary" : "ghost"}
        >
          {props.narrow ? "Back to list" : "Close details"}
        </OctantButton>
      </header>

      <p className="agents-center-detail__state">
        <span data-lifecycle={props.summary.lifecycleStatus}>
          {RUN_STATUS_PRESENTATION[props.summary.lifecycleStatus].label}
        </span>
        <span>{agentRunAcknowledgementLabel(props.summary.resultAcknowledgement)}</span>
        <span>{agentRunUsageQualityLabel(props.summary.usageQuality)}</span>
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
            variant="default"
          >
            Open thread
          </OctantButton>
        )}
        {stoppable ? (
          <OctantButton onClick={() => setConfirmingStop(true)} type="button" variant="secondary">
            Stop agents
          </OctantButton>
        ) : null}
        {canRetry ? (
          <OctantButton
            onClick={() =>
              void props.controls
                .retry({ runId: String(props.summary.runId), version: props.summary.version })
                .then((message) => {
                  if (message !== undefined) props.controller.setNotice(message);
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
                  if (message !== undefined) props.controller.setNotice(message);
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
                  if (message !== undefined) props.controller.setNotice(message);
                })
            }
            type="button"
            variant="secondary"
          >
            Acknowledge
          </OctantButton>
        ) : null}
      </div>

      {confirmingStop && stoppable ? (
        <div
          aria-label="Confirm stopping this run"
          className="agents-center-detail__confirm"
          role="group"
        >
          <p>
            Stop this run and any agents it started? Their work is cancelled and cannot be resumed.
          </p>
          <div>
            <OctantButton
              onClick={() => {
                setConfirmingStop(false);
                void props.controls
                  .cancel({ runId: String(props.summary.runId) })
                  .then((message) => {
                    if (message !== undefined) props.controller.setNotice(message);
                  });
              }}
              type="button"
              variant="destructive"
            >
              Stop this run
            </OctantButton>
            <OctantButton onClick={() => setConfirmingStop(false)} type="button" variant="ghost">
              Keep running
            </OctantButton>
          </div>
        </div>
      ) : null}

      {lifecycleStatus === "running" || lifecycleStatus === "waiting" ? (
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
                if (message !== undefined) props.controller.setNotice(message);
                else setSteerMessage("");
              });
          }}
        >
          <label htmlFor={steerId}>Steer message</label>
          <OctantInput
            id={steerId}
            onChange={(event) => setSteerMessage(event.target.value)}
            value={steerMessage}
          />
          <OctantButton disabled={steerMessage.trim() === ""} type="submit" variant="secondary">
            Steer
          </OctantButton>
        </form>
      ) : null}

      <dl className="agents-center-detail__facts">
        <div>
          <dt>Parent thread</dt>
          <dd>{props.summary.parentThreadTitle}</dd>
        </div>
        <div>
          <dt>Mode</dt>
          <dd>{agentRunModeLabel(props.summary.mode)}</dd>
        </div>
        <div>
          <dt>Project</dt>
          <dd>
            <ProjectNamed {...agentRunProject(props.summary, props.projectNames)} />
          </dd>
        </div>
        <div>
          <dt>Provider / model</dt>
          <dd>
            {props.providerLabels.get(String(props.summary.route.requestedProviderInstanceId)) ??
              String(props.summary.route.requestedProviderInstanceId)}{" "}
            · {agentRunRouteLabel(props.summary)}
          </dd>
        </div>
        <div>
          <dt>Workspace</dt>
          <dd>
            {agentRunWorkspaceLabel(props.summary.workspaceKind)}
            {props.summary.workspaceKind !== "code-worktree" ? null : props.summary.source ===
              undefined ? (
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
          <dd>{props.summary.role}</dd>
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
