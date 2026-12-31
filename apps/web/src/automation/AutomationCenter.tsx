import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_SCOPE_OPTIONS } from "../shell/threadScopeLabels";
import "../styles/surface-table.css";
import "../styles/automation.css";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type {
  AutomationEventSourceChoice,
  AutomationThreadDefinition,
  AutomationThreadDefinitionDraft,
  AutomationNotificationDeliveryReceipt,
  AutomationRun,
  AutomationSummary,
} from "@octant/contracts";
import type { AutomationClient, AutomationClientCommand } from "@octant/client-runtime";
import type { AutomationNotificationClient } from "@octant/client-runtime/automation-notification-client";
import type { PlaybookClient } from "@octant/client-runtime/playbook-client";
import { environmentLabel as sharedEnvironmentLabel } from "@octant/client-runtime/environment-selection";
import {
  arrangeItems,
  DEFAULT_LIST_ARRANGEMENT,
  LIST_GROUPING_LABELS,
  LIST_SORT_LABELS,
  LIST_STATUS_LABELS,
  matchesListStatus,
  type ArrangeableItem,
  type ListArrangement,
  type ListGrouping,
  type ListSort,
  type ListStatusFilter,
} from "@octant/client-runtime/list-arrangement";
import { receiptCapabilitiesText } from "@octant/domain/access-level-names";
import {
  automationModelKey,
  automationRunLevelChoices,
  automationStoredRunLevel,
} from "@octant/domain/automation-editor-form";
import {
  CalendarClock,
  Ellipsis,
  FolderInput,
  History,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Webhook,
  X,
  type IconComponent,
} from "../ui/icons";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import {
  automationTotalsLine,
  nextRunCell,
  routineListStatus,
  routineStateCell,
  runStripCells,
  runStripSummary,
} from "@octant/domain/automation-table";
import { RoutineCalendar } from "./RoutineCalendar";
import { RoutineComposer } from "./RoutineComposer";
import { routineFileSourceLabel } from "@octant/domain/routine-file-source-presentation";
import {
  ROUTINE_REQUEST_SUGGESTIONS,
  type RoutineRequestDraft,
} from "@octant/domain/routine-request-draft";
import {
  routineHasCompleted,
  routineScheduleLabel,
  threadWaitPhrase,
} from "@octant/domain/routine-presentation";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { FilterMenu, FilterMenuGroup } from "../surface/FilterMenu";
import { Surface, SurfaceHeader, SurfaceSection } from "../surface/SurfaceHeader";
import { EmptyCell, LeadingMark, StateCell } from "../surface/SurfaceTableCells";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import {
  OctantMenu,
  OctantMenuCheckboxItem,
  OctantMenuSeparator,
  OctantMenuRoot,
  OctantMenuTrigger,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuPopup,
  OctantMenuItem,
} from "../ui/base/OctantMenu";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { AutomationFileSourceStatus } from "./AutomationFileSourceStatus";
import { AutomationEventSourceStatus } from "./AutomationEventSourceStatus";
import type { LoadWebhookDeliveries } from "./AutomationWebhookDeliveries";
import { AutomationDefinitionEditor } from "./AutomationDefinitionEditor";
import { automationDraftKey, keptAutomationDraft } from "./automationEditorDraft";
import { viewerTimeZone } from "./viewerTimeZone";
import {
  automationBlockedMessage,
  automationFinishWaitSummary,
  automationLifecycleLabel,
  automationMissedRunPolicyLabel,
  automationNextRunLabel,
  automationRunIsActive,
  automationRunResultLabel,
  automationRunStatusLabel,
  AUTOMATION_RUN_PRESENTATION,
  automationRunThreadTarget,
  automationTriggerSummary,
  formatAutomationInstant,
  formatCoordinatorPlaybookChoiceLabel,
  resolveAutomationPlaybookTarget,
  type AutomationCoordinatorOption,
  type AutomationEditorCatalog,
  type AutomationFormatOptions,
  type AutomationThreadTarget,
} from "@octant/domain/automation-center-model";
import { routineMissedRunsApply } from "@octant/domain/routine-schedule-form";
import {
  RetryOnLoadFailure,
  retryableLazy,
  type RetryableLazy,
} from "../checkout/RetryOnLoadFailure";
import {
  useAutomationCenterController,
  type AutomationCenterController,
  type AutomationCenterFilter,
} from "./useAutomationCenterController";
import { OctantAlert } from "../ui/base/OctantAlert";
import { PageSection } from "../surface/PageSection";
import { interfaceLocale } from "../theme/interfaceLocale";
import type { WorkflowsViewProps } from "./workflows/WorkflowsView";
import { StatusMark } from "../ui/StatusMark";

/**
 * The shared Automation Center: one host-owned surface for Work and Code
 * automations. The default view is a compact scan path (search, mode filters,
 * rows, one primary create action); everything else lives behind row overflow
 * and detail disclosure. Waiting/failure/completion rows navigate to the
 * ordinary thread once a thread-creation receipt exists.
 */
// The Workflows page loads when the person first opens it, so the shell's
// start-up bundle does not carry it.
const WorkflowsView = lazy(() =>
  import("./workflows/WorkflowsView").then((module) => ({ default: module.WorkflowsView })),
);
// Reuse the coordinator's lazy Playbooks dialog so both entry points share one
// client, command set, confirmation flow and zero startup bundle cost.
const CoordinatorPlaybooksPanel = retryableLazy(
  () => import("../checkout/CoordinatorPlaybooksPanel"),
);

function LoadedPlaybooksPanel<P extends object>(input: {
  readonly part: RetryableLazy<P>;
  readonly props: P;
}) {
  const Part = input.part.current();
  return <Part {...input.props} />;
}

export interface AutomationPlaybooksProps {
  readonly serverUrl: string;
  readonly windowCapability: string;
  /** Optional injected client for deterministic tests. */
  readonly client?: Pick<PlaybookClient, "read" | "execute">;
}

type AutomationSection = "routines" | "workflows";

export interface AutomationCenterProps {
  readonly client: AutomationClient;
  readonly catalog: AutomationEditorCatalog;
  readonly notificationClient?: AutomationNotificationClient;
  readonly onOpenThread?: (target: AutomationThreadTarget & { readonly title: string }) => void;
  /**
   * Authorized host credentials for opening the existing coordinator Playbooks
   * dialog from Automations. Absent when this window has no capability.
   */
  readonly playbooks?: AutomationPlaybooksProps;
  /** Narrow layouts show one full-height detail view and preserve list state. */
  readonly narrow?: boolean;
  /** IANA timezone for display instants; defaults to the viewer's local zone. */
  readonly displayTimeZone?: string;
  /** Injectable strict-UTC clock for deterministic confirmation instants. */
  readonly now?: () => string;
  /** Injectable UUID source for command request identifiers. */
  readonly generateId?: () => string;
  /**
   * What each connected host is called, and which one is this machine. A
   * routine is owned and run by exactly one host, so a row that does not say
   * which is a row you cannot act on from the wrong machine.
   */
  readonly environmentNames?: ReadonlyMap<string, string>;
  readonly localHostId?: string;
  /** A routine to open when the center is shown, e.g. from a thread's Environment. */
  readonly focusAutomationId?: string;
  /**
   * Only enabled hosts offer the Workflows tab. Explicit history and run links
   * remain usable while runs are suspended.
   */
  readonly workflows?: Omit<
    WorkflowsViewProps,
    "projects" | "offered" | "narrow" | "now" | "generateId" | "onOpenThread"
  > & { readonly openHistory?: boolean };
  readonly initialSection?: AutomationSection;
}

type EditorState =
  | { readonly kind: "closed" }
  | { readonly kind: "create"; readonly requestDraft?: RoutineRequestDraft }
  | {
      readonly kind: "edit";
      /** As it was when Edit opened, so a save over a newer version is refused. */
      readonly automation: AutomationThreadDefinition;
    };

const STATUS_OPTIONS = (
  [
    "any",
    "active",
    "needs-attention",
    "finished",
  ] as const satisfies ReadonlyArray<ListStatusFilter>
).map((value) => ({ value, label: LIST_STATUS_LABELS[value] }));
const GROUPING_OPTIONS = (
  ["none", "environment", "project"] as const satisfies ReadonlyArray<ListGrouping>
).map((value) => ({ value, label: LIST_GROUPING_LABELS[value] }));
const SORT_OPTIONS = (["recent", "name"] as const satisfies ReadonlyArray<ListSort>).map(
  (value) => ({ value, label: LIST_SORT_LABELS[value] }),
);

const FILTERS: readonly { readonly value: AutomationCenterFilter; readonly label: string }[] = [
  { value: "all", label: "All" },
  ...THREAD_SCOPE_OPTIONS.map(({ id, label }) => ({ value: id, label })),
];

export function AutomationCenter(props: AutomationCenterProps) {
  const controller = useAutomationCenterController({ client: props.client });
  // A form left with something typed in it is still open when the page is.
  const [editor, setEditor] = useState<EditorState>(() =>
    props.focusAutomationId === undefined &&
    keptAutomationDraft(automationDraftKey(undefined)) !== undefined
      ? { kind: "create" }
      : { kind: "closed" },
  );
  const timeZone = props.displayTimeZone ?? viewerTimeZone();
  const workflowsEnabled = props.workflows?.settings.workflowsEnabled === true;
  const workflowTarget =
    props.workflows?.focusRun ?? (props.workflows?.openHistory ? "history" : undefined);
  const [section, setSection] = useState<AutomationSection>(
    workflowTarget === undefined ? (props.initialSection ?? "routines") : "workflows",
  );
  useEffect(() => {
    if (workflowTarget !== undefined) setSection("workflows");
  }, [workflowTarget]);
  const showingWorkflows =
    section === "workflows" && (workflowsEnabled || workflowTarget !== undefined);
  const [eventSources, setEventSources] = useState<ReadonlyArray<AutomationEventSourceChoice>>([]);
  useEffect(() => {
    if (editor.kind === "closed" || props.client.eventSources === undefined) return;
    const controller = new AbortController();
    void props.client
      .eventSources(controller.signal)
      .then((choices) => {
        if (!controller.signal.aborted) setEventSources(choices);
      })
      .catch(() => {
        if (!controller.signal.aborted) setEventSources([]);
      });
    return () => controller.abort();
  }, [editor.kind, props.client]);
  const [describeRequest, setDescribeRequest] = useState<string>();
  const [pendingFocusId, setPendingFocusId] = useState<string | undefined>(undefined);
  const [selectedPlaybookTarget, setSelectedPlaybookTarget] =
    useState<AutomationCoordinatorOption>();
  const playbookRestoreFocusRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const coordinators = props.catalog.coordinators ?? [];
  const activePlaybookTarget =
    selectedPlaybookTarget === undefined || props.playbooks === undefined
      ? undefined
      : coordinators.find(
          (candidate) =>
            String(candidate.hostId) === String(selectedPlaybookTarget.hostId) &&
            String(candidate.projectId) === String(selectedPlaybookTarget.projectId) &&
            String(candidate.threadId) === String(selectedPlaybookTarget.threadId),
        );
  useEffect(() => {
    if (selectedPlaybookTarget !== undefined && activePlaybookTarget === undefined) {
      setSelectedPlaybookTarget(undefined);
    }
  }, [activePlaybookTarget, selectedPlaybookTarget]);
  const openPlaybooks = (
    target: AutomationCoordinatorOption,
    trigger: HTMLElement | null,
  ): void => {
    if (props.playbooks === undefined) return;
    const matched = coordinators.find(
      (candidate) =>
        String(candidate.hostId) === String(target.hostId) &&
        String(candidate.projectId) === String(target.projectId) &&
        String(candidate.threadId) === String(target.threadId),
    );
    if (matched === undefined) return;
    playbookRestoreFocusRef.current = trigger;
    setSelectedPlaybookTarget(matched);
  };
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [view, setView] = useState<"list" | "calendar">("list");
  const [calendarMonth, setCalendarMonth] = useState<string | undefined>(undefined);
  const [arrangement, setArrangement] = useState<ListArrangement>(DEFAULT_LIST_ARRANGEMENT);
  const filterCount =
    (arrangement.status === DEFAULT_LIST_ARRANGEMENT.status ? 0 : 1) +
    (arrangement.grouping === DEFAULT_LIST_ARRANGEMENT.grouping ? 0 : 1) +
    (arrangement.sort === DEFAULT_LIST_ARRANGEMENT.sort ? 0 : 1) +
    (controller.filter === "all" ? 0 : 1) +
    (includeCompleted ? 1 : 0);
  const resetFilters = () => {
    setArrangement(DEFAULT_LIST_ARRANGEMENT);
    controller.setFilter("all");
    setIncludeCompleted(false);
  };
  // The rows on screen may still answer the search the field held a moment
  // ago, so an emptied field does not turn a list with no match into a page
  // with no automations while the whole list is on its way back.
  const searching = controller.search.trim().length > 0 || controller.listAnswers === "search";
  const hasActiveFilters = searching || filterCount > 0 || controller.listAnswers === "filters";
  const generateId = props.generateId ?? (() => crypto.randomUUID());
  // Dates here follow the interface's locale, as every other page's do.
  const format: AutomationFormatOptions = {
    ...(interfaceLocale === undefined ? {} : { locale: interfaceLocale }),
    ...(props.displayTimeZone === undefined ? {} : { timeZone: props.displayTimeZone }),
  };
  // Read once per render rather than per row, so every row on a page agrees
  // about what "tomorrow" means.
  const nowInstant = (props.now ?? (() => new Date().toISOString()))();
  // One vocabulary for what an environment is called, shared with the sidebar
  // filter, so a row and the filter above it never disagree about a host's name.
  const environmentLabel = (hostId: string): string => {
    const named = props.environmentNames?.get(hostId);
    return sharedEnvironmentLabel({
      hostId,
      ...(named === undefined ? {} : { hostDisplayName: named }),
      ...(props.localHostId === undefined ? {} : { localHostId: props.localHostId }),
    });
  };

  // An automation may run in a Project the form does not offer yet.
  const projectNames = new Map(
    [...(props.catalog.workflowProjects ?? []), ...props.catalog.projects].map((project) => [
      String(project.projectId),
      project.name,
    ]),
  );

  useEffect(() => {
    if (pendingFocusId === undefined || controller.selectedId !== undefined) return;
    const row = listRef.current?.querySelector<HTMLButtonElement>(
      `[data-automation-row="${pendingFocusId}"]`,
    );
    row?.focus();
    setPendingFocusId(undefined);
  }, [pendingFocusId, controller.selectedId]);

  const detailOpen = controller.selectedId !== undefined || editor.kind !== "closed";
  const hideListForNarrow = props.narrow === true && detailOpen;

  async function runSummaryCommand(
    summary: AutomationSummary,
    command: AutomationClientCommand,
    successNotice: string,
  ) {
    await controller.execute(command, successNotice);
  }

  const { focusAutomationId } = props;
  const { select: selectAutomation } = controller;
  useEffect(() => {
    if (focusAutomationId !== undefined) selectAutomation(focusAutomationId);
  }, [focusAutomationId, selectAutomation]);

  function selectRow(automationId: string) {
    setEditor({ kind: "closed" });
    const summary =
      controller.list.status === "ready" || controller.list.status === "refreshing"
        ? controller.list.items.find((item) => String(item.id) === automationId)
        : undefined;
    controller.select(
      automationId,
      summary?.trigger.kind === "file-arrival" ? { fileSourceReview: true } : undefined,
    );
  }

  function backToList() {
    const focusId = controller.selectedId;
    setEditor({ kind: "closed" });
    controller.select(undefined);
    if (focusId !== undefined) setPendingFocusId(focusId);
  }

  async function submitEditor(
    draft: AutomationThreadDefinitionDraft,
    placement?: { readonly targetThreadId: string },
  ): Promise<string | undefined> {
    const target = placement === undefined ? {} : { targetThreadId: placement.targetThreadId };
    const command: AutomationClientCommand =
      editor.kind === "edit"
        ? ({
            kind: "update-automation",
            automationId: editor.automation.id,
            expectedVersion: editor.automation.version,
            definition: draft,
            ...target,
          } as AutomationClientCommand)
        : ({
            kind: "create-automation",
            automationId: generateId(),
            expectedVersion: 0,
            definition: draft,
            ...target,
          } as unknown as AutomationClientCommand);
    const outcome = await controller.execute(
      command,
      editor.kind === "edit" ? "Automation updated." : "Automation created.",
    );
    if (outcome.kind === "automation-created" || outcome.kind === "automation-updated") {
      setEditor({ kind: "closed" });
      return undefined;
    }
    if (
      outcome.kind === "automation-command-failed" ||
      outcome.kind === "automation-transport-failed"
    ) {
      return outcome.message;
    }
    return "The automation was not saved.";
  }

  const workflowProjects =
    props.catalog.workflowProjects ??
    props.catalog.projects.flatMap((project) =>
      project.mode === THREAD_ROUTE.folder || project.mode === THREAD_ROUTE.checkout
        ? [{ projectId: String(project.projectId), name: project.name, mode: project.mode }]
        : [],
    );
  const serverProjects = new Set(
    props.catalog.projects.flatMap((project) =>
      project.serverLocation === undefined ? [] : [String(project.projectId)],
    ),
  );
  const workflowOffered = workflowProjects.flatMap((project) =>
    (props.catalog.models ?? [])
      .filter(
        (model) =>
          model.mode === project.mode && model.onServer === serverProjects.has(project.projectId),
      )
      .map(({ label, modelId, providerInstanceId }) => ({
        projectId: project.projectId,
        providerInstanceId,
        modelId,
        label,
      })),
  );
  // With no automation yet, the page is its suggestions. An open form takes
  // their place: beside it they were squeezed into narrow columns.
  const firstForm =
    editor.kind !== "closed" &&
    controller.list.status === "ready" &&
    controller.list.items.length === 0 &&
    !hasActiveFilters;
  const listTotals =
    controller.list.status === "ready" || controller.list.status === "refreshing"
      ? controller.list.totals
      : undefined;
  return (
    <Surface
      ariaLabel="Automations"
      className="automation-center"
      // A detail opens inside the page's own column: a page that widened for it
      // moved its title and its list under the pointer.
      measure="list"
      header={
        <SurfaceHeader
          actions={
            <>
              {/* The page's creating action stands before the switch, so the
                  switch ends on the header's right edge on both tabs; on
                  Workflows there is nothing to create here and no room is
                  held for it. */}
              {showingWorkflows ? null : (
                <OctantMenu
                  items={[
                    {
                      value: "describe",
                      label: "Describe with Octant",
                      description: "Say what to do and when, in your own words.",
                      icon: <Sparkles aria-hidden="true" size={16} />,
                    },
                    {
                      value: "manual",
                      label: "Create manually",
                      description: "Set the trigger, task and approval yourself.",
                      icon: <Pencil aria-hidden="true" size={16} />,
                    },
                  ]}
                  onValueChange={(value) => {
                    if (value === "describe") {
                      setDescribeRequest("");
                      return;
                    }
                    controller.select(undefined);
                    setEditor({ kind: "create" });
                  }}
                  selectionMode="action"
                  trigger={
                    <>
                      <Plus aria-hidden="true" size={16} />
                      New automation
                    </>
                  }
                  // An open form ends in its own bright Save, so this steps back.
                  triggerClassName={octantButtonClassName({
                    variant: editor.kind === "closed" ? "default" : "secondary",
                  })}
                  triggerLabel="New automation"
                  value=""
                />
              )}
              {workflowsEnabled ? (
                <OctantToggleGroup<AutomationSection>
                  aria-label="Choose a page"
                  className="automation-center__sections segmented"
                  onValueChange={(value) => {
                    const next = value[0];
                    if (next !== undefined) setSection(next);
                  }}
                  value={[section]}
                >
                  <OctantToggleGroupItem
                    className="automation-center__section segment"
                    value="routines"
                  >
                    Automations
                  </OctantToggleGroupItem>
                  <OctantToggleGroupItem
                    className="automation-center__section segment"
                    value="workflows"
                  >
                    Workflows
                  </OctantToggleGroupItem>
                </OctantToggleGroup>
              ) : null}
            </>
          }
          // The title names the page the switch shows: "Automations" over
          // the Workflows page read as the wrong page.
          title={showingWorkflows ? "Workflows" : "Automations"}
        />
      }
    >
      {showingWorkflows && props.workflows !== undefined ? (
        <Suspense fallback={<OctantEmpty state="loading" title="Loading workflows" />}>
          <WorkflowsView
            {...props.workflows}
            generateId={generateId}
            now={() => Date.parse(nowInstant)}
            offered={workflowOffered}
            triggerClient={props.client}
            onOpenThread={(target) => props.onOpenThread?.(target)}
            projects={workflowProjects}
            {...(props.narrow === undefined ? {} : { narrow: props.narrow })}
          />
        </Suspense>
      ) : (
        <>
          {controller.notice === undefined ? null : (
            <div className="automation-center__notice" role="status">
              <span>{controller.notice}</span>
              <OctantButton onClick={controller.clearNotice} type="button" variant="ghost">
                Dismiss
              </OctantButton>
            </div>
          )}

          {describeRequest === undefined ? null : (
            <RoutineComposer
              initialRequest={describeRequest}
              key={describeRequest}
              now={nowInstant}
              onCancel={() => setDescribeRequest(undefined)}
              onConfirm={(requestDraft) => {
                controller.select(undefined);
                setDescribeRequest(undefined);
                setEditor({ kind: "create", requestDraft });
              }}
              timeZone={timeZone}
            />
          )}
          <div
            className="automation-center__body"
            data-detail-open={detailOpen && !firstForm ? "true" : "false"}
            data-narrow={props.narrow === true}
          >
            {hideListForNarrow || firstForm ? null : (
              <div className="automation-center__list-pane">
                {controller.list.status === "ready" &&
                controller.list.items.length === 0 &&
                !hasActiveFilters ? (
                  <SurfaceSection label="Suggested automations">
                    <div className="automation-center__suggestion-grid">
                      {ROUTINE_REQUEST_SUGGESTIONS.map((suggestion) => (
                        <OctantButton
                          className="automation-center__suggestion"
                          key={suggestion.label}
                          onClick={() => setDescribeRequest(suggestion.request)}
                          type="button"
                          variant="bare"
                        >
                          <strong>{suggestion.label}</strong>
                          <span>{suggestion.request}</span>
                        </OctantButton>
                      ))}
                      {/* The last card is the person's own: it opens the same
                          dialog empty, and fills the grid's last row. Drawn
                          open, it reads as the blank one. */}
                      <OctantButton
                        className="automation-center__suggestion automation-center__suggestion--new"
                        onClick={() => setDescribeRequest("")}
                        type="button"
                        variant="bare"
                      >
                        <strong>Write your own</strong>
                        <span>Say what to do and when, in your own words</span>
                      </OctantButton>
                    </div>
                  </SurfaceSection>
                ) : null}
                {controller.list.status === "ready" &&
                controller.list.items.length === 0 &&
                !hasActiveFilters &&
                props.playbooks !== undefined &&
                coordinators.length > 0 ? (
                  <SurfaceSection label="Coordinator playbooks">
                    <AutomationPlaybooksControl
                      coordinators={coordinators}
                      onOpen={openPlaybooks}
                    />
                  </SurfaceSection>
                ) : null}
                {controller.list.status === "ready" &&
                controller.list.items.length === 0 &&
                !hasActiveFilters ? null : (
                  <div
                    aria-label="Automation controls"
                    className="surface-toolbar surface-toolbar--table"
                    role="group"
                  >
                    <label className="surface-toolbar__search automation-center__search">
                      <span className="sr-only">Search automations</span>
                      <Search aria-hidden="true" size={16} />
                      <OctantInput
                        onChange={(event) => controller.setSearch(event.target.value)}
                        placeholder="Search automations"
                        type="search"
                        value={controller.search}
                      />
                    </label>
                    {listTotals === undefined ? null : (
                      <span className="oct-meta automation-center__totals">
                        {automationTotalsLine(listTotals)}
                      </span>
                    )}
                    {props.playbooks === undefined || coordinators.length === 0 ? null : (
                      <AutomationPlaybooksControl
                        coordinators={coordinators}
                        onOpen={openPlaybooks}
                      />
                    )}
                    <FilterMenu count={filterCount} onReset={resetFilters}>
                      <FilterMenuGroup<ListStatusFilter>
                        label="Status"
                        onChange={(status) => setArrangement({ ...arrangement, status })}
                        options={STATUS_OPTIONS}
                        value={arrangement.status}
                      />
                      <FilterMenuGroup<ListGrouping>
                        label="Group"
                        onChange={(grouping) => setArrangement({ ...arrangement, grouping })}
                        options={GROUPING_OPTIONS}
                        separated
                        value={arrangement.grouping}
                      />
                      <FilterMenuGroup<ListSort>
                        label="Sort"
                        onChange={(sort) => setArrangement({ ...arrangement, sort })}
                        options={SORT_OPTIONS}
                        separated
                        value={arrangement.sort}
                      />
                      <FilterMenuGroup<AutomationCenterFilter>
                        label="Threads"
                        onChange={controller.setFilter}
                        options={FILTERS}
                        separated
                        value={controller.filter}
                      />
                      <OctantMenuSeparator />
                      <OctantMenuCheckboxItem
                        checked={includeCompleted}
                        closeOnClick={false}
                        label="Show completed"
                        onCheckedChange={setIncludeCompleted}
                      >
                        Show completed
                      </OctantMenuCheckboxItem>
                    </FilterMenu>
                    <OctantToggleGroup<typeof view>
                      aria-label="Choose a view"
                      className="automation-center__views segmented"
                      onValueChange={(value) => {
                        const next = value[0];
                        if (next !== undefined) setView(next);
                      }}
                      value={[view]}
                    >
                      <OctantToggleGroupItem
                        className="automation-center__view segment"
                        value="list"
                      >
                        List
                      </OctantToggleGroupItem>
                      <OctantToggleGroupItem
                        className="automation-center__view segment"
                        value="calendar"
                      >
                        Calendar
                      </OctantToggleGroupItem>
                    </OctantToggleGroup>
                  </div>
                )}

                {controller.list.status === "ready" &&
                controller.list.items.length === 0 &&
                !hasActiveFilters ? null : view === "calendar" &&
                  (controller.list.status === "ready" ||
                    controller.list.status === "refreshing") ? (
                  <RoutineCalendar
                    month={calendarMonth ?? nowInstant}
                    now={nowInstant}
                    onMonthChange={setCalendarMonth}
                    onSelect={selectRow}
                    // The calendar draws what the list would draw: the same search,
                    // the same filters, the same status, the same completed rows
                    // hidden or shown. Two views of one set that disagreed about
                    // which routines exist would be two answers to one question.
                    routines={controller.list.items.filter(
                      (summary) =>
                        (includeCompleted ||
                          !routineHasCompleted(summary.trigger, summary.nextDueAt)) &&
                        matchesListStatus(
                          arrangeableRoutine(summary, undefined),
                          arrangement.status,
                        ),
                    )}
                    {...(controller.selectedId === undefined
                      ? {}
                      : { selectedId: String(controller.selectedId) })}
                    timeZone={timeZone}
                  />
                ) : (
                  <AutomationListBody
                    arrangement={arrangement}
                    controller={controller}
                    format={format}
                    listRef={listRef}
                    onResetFilters={() => {
                      resetFilters();
                      controller.setSearch("");
                    }}
                    onlySearch={filterCount === 0 && searching}
                    onShowCompleted={() => setIncludeCompleted(true)}
                    onRunCommand={runSummaryCommand}
                    onSelect={selectRow}
                    coordinators={coordinators}
                    {...(props.playbooks === undefined ? {} : { onOpenPlaybooks: openPlaybooks })}
                    projectNames={projectNames}
                    environmentLabel={environmentLabel}
                    {...(props.localHostId === undefined ? {} : { localHostId: props.localHostId })}
                    now={nowInstant}
                    includeCompleted={includeCompleted}
                    generateId={generateId}
                  />
                )}
              </div>
            )}

            {editor.kind === "create" ? (
              <div className="automation-center__detail-pane">
                <AutomationDefinitionEditor
                  catalog={{ ...props.catalog, eventSources }}
                  {...(editor.requestDraft === undefined
                    ? {}
                    : { initialRequestDraft: editor.requestDraft })}
                  {...(props.localHostId === undefined ? {} : { localHostId: props.localHostId })}
                  onCancel={() => setEditor({ kind: "closed" })}
                  onSubmit={submitEditor}
                  timeZone={timeZone}
                  {...(props.now === undefined ? {} : { now: props.now })}
                  {...(props.generateId === undefined ? {} : { generateId: props.generateId })}
                />
              </div>
            ) : editor.kind === "edit" ? (
              <div className="automation-center__detail-pane">
                <AutomationDefinitionEditor
                  catalog={{ ...props.catalog, eventSources }}
                  {...(props.localHostId === undefined ? {} : { localHostId: props.localHostId })}
                  {...(props.client.webhookDeliveries === undefined
                    ? {}
                    : { webhookDeliveries: props.client.webhookDeliveries })}
                  initial={editor.automation}
                  onCancel={() => setEditor({ kind: "closed" })}
                  onSubmit={submitEditor}
                  timeZone={timeZone}
                  {...(props.now === undefined ? {} : { now: props.now })}
                  {...(props.generateId === undefined ? {} : { generateId: props.generateId })}
                />
              </div>
            ) : controller.selectedId === undefined ? null : (
              <div className="automation-center__detail-pane">
                <AutomationDetail
                  controller={controller}
                  modelLabel={(model) =>
                    props.catalog.models?.find(
                      (option) => automationModelKey(option) === automationModelKey(model),
                    )?.label
                  }
                  {...(props.client.webhookDeliveries === undefined
                    ? {}
                    : { webhookDeliveries: props.client.webhookDeliveries })}
                  format={format}
                  generateId={generateId}
                  environmentLabel={environmentLabel}
                  {...(props.localHostId === undefined ? {} : { localHostId: props.localHostId })}
                  narrow={props.narrow === true}
                  onBack={backToList}
                  onEdit={(automation) => setEditor({ kind: "edit", automation })}
                  {...(props.notificationClient === undefined
                    ? {}
                    : { notificationClient: props.notificationClient })}
                  {...(props.onOpenThread === undefined
                    ? {}
                    : { onOpenThread: props.onOpenThread })}
                  coordinators={coordinators}
                  {...(props.playbooks === undefined ? {} : { onOpenPlaybooks: openPlaybooks })}
                  projectNames={projectNames}
                />
              </div>
            )}
          </div>
          {activePlaybookTarget !== undefined && props.playbooks !== undefined ? (
            <RetryOnLoadFailure onRetry={CoordinatorPlaybooksPanel.retry} what="Playbooks">
              <Suspense fallback={null}>
                <LoadedPlaybooksPanel
                  key={`${activePlaybookTarget.hostId}:${activePlaybookTarget.projectId}:${activePlaybookTarget.threadId}`}
                  part={CoordinatorPlaybooksPanel}
                  props={{
                    coordinatorThreadId: activePlaybookTarget.threadId,
                    onClose: () => setSelectedPlaybookTarget(undefined),
                    restoreFocus: playbookRestoreFocusRef,
                    serverUrl: props.playbooks.serverUrl,
                    windowCapability: props.playbooks.windowCapability,
                    ...(props.playbooks.client === undefined
                      ? {}
                      : { client: props.playbooks.client }),
                  }}
                />
              </Suspense>
            </RetryOnLoadFailure>
          ) : null}
        </>
      )}
    </Surface>
  );
}

function AutomationPlaybooksControl(props: {
  readonly coordinators: ReadonlyArray<AutomationCoordinatorOption>;
  readonly onOpen: (target: AutomationCoordinatorOption, trigger: HTMLElement | null) => void;
}) {
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const first = props.coordinators[0];
  if (first === undefined) return null;
  if (props.coordinators.length === 1) {
    return (
      <OctantButton
        onClick={(event) => props.onOpen(first, event.currentTarget)}
        size="sm"
        type="button"
        variant="secondary"
      >
        Playbooks
      </OctantButton>
    );
  }
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger
        ref={menuTriggerRef}
        render={<OctantButton size="sm" type="button" variant="secondary" />}
      >
        Playbooks
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end">
          <OctantMenuPopup aria-label="Coordinator playbooks">
            {props.coordinators.map((coordinator) => (
              <OctantMenuItem
                key={`${coordinator.hostId}:${coordinator.projectId}:${coordinator.threadId}`}
                onClick={() => props.onOpen(coordinator, menuTriggerRef.current)}
              >
                {formatCoordinatorPlaybookChoiceLabel(coordinator, props.coordinators)}
              </OctantMenuItem>
            ))}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

function AutomationListBody(props: {
  readonly controller: AutomationCenterController;
  readonly format: AutomationFormatOptions;
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly onResetFilters: () => void;
  /** Only the search narrows the list, so its way back is Clear search. */
  readonly onlySearch: boolean;
  readonly onShowCompleted: () => void;
  readonly onRunCommand: (
    summary: AutomationSummary,
    command: AutomationClientCommand,
    successNotice: string,
  ) => Promise<void>;
  readonly onSelect: (automationId: string) => void;
  readonly coordinators: ReadonlyArray<AutomationCoordinatorOption>;
  readonly onOpenPlaybooks?: (
    target: AutomationCoordinatorOption,
    trigger: HTMLElement | null,
  ) => void;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly environmentLabel: (hostId: string) => string;
  readonly localHostId?: string;
  readonly arrangement: ListArrangement;
  readonly now: string;
  readonly includeCompleted: boolean;
  readonly generateId: () => string;
}) {
  const { controller } = props;
  const [switching, setSwitching] = useState<ReadonlySet<string>>(() => new Set());
  const [archivingSummary, setArchivingSummary] = useState<AutomationSummary>();
  const switchRoutine = async (id: string, command: () => Promise<void>) => {
    setSwitching((current) => new Set([...current, id]));
    try {
      await command();
    } finally {
      setSwitching((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  };
  if (controller.list.status === "loading") {
    return <OctantEmpty state="loading" title="Loading automations" />;
  }
  if (controller.list.status === "unavailable") {
    return (
      <OctantEmpty
        action={{ label: "Retry", onClick: controller.retryList }}
        message={controller.list.message}
        role="alert"
        state="disconnected"
        title="Automations are unavailable"
      />
    );
  }
  const arranging = {
    summaries: controller.list.items,
    arrangement: props.arrangement,
    projectNames: props.projectNames,
    environmentLabel: props.environmentLabel,
  };
  const groups = arrangeRoutines({ ...arranging, includeCompleted: props.includeCompleted });
  if (
    groups.length === 0 &&
    !props.includeCompleted &&
    arrangeRoutines({ ...arranging, includeCompleted: true }).length > 0
  ) {
    // Every row left is a routine that has run its last time, and those are
    // hidden. Clearing a search or a filter would bring none of them back.
    return (
      <OctantEmpty
        layout="line"
        action={
          <OctantButton onClick={props.onShowCompleted} type="button" variant="link">
            Show completed
          </OctantButton>
        }
        title="Only completed automations are left."
      />
    );
  }
  if (groups.length === 0) {
    // A search or filter with no match says so in one line where the rows
    // were, with the one way back as a link, as every no-match does.
    return (
      <OctantEmpty
        layout="line"
        action={
          <OctantButton onClick={props.onResetFilters} type="button" variant="link">
            {props.onlySearch ? "Clear search" : "Clear filters"}
          </OctantButton>
        }
        title="No automations match."
      />
    );
  }
  return (
    <div
      aria-busy={controller.list.status === "refreshing"}
      className="automation-center__groups"
      ref={props.listRef}
    >
      {/* The column names, drawn once over every group. Each row says the
          same things in its own accessible name, so this line is for the eye. */}
      <div aria-hidden="true" className="surface-table__head automation-table__head">
        <span>Automation</span>
        <span>Recent runs</span>
        <span className="automation-table__time">Next run</span>
        <span className="automation-table__state">State</span>
        <span className="automation-table__compact">Next / state</span>
        <span />
        <span />
      </div>
      {groups.map((group) => (
        <section className="automation-center__group" key={group.heading}>
          {group.heading === "" ? null : (
            <h3 className="oct-section-label automation-center__group-heading">{group.heading}</h3>
          )}
          <ul
            aria-label={group.heading === "" ? "Automations" : `Automations in ${group.heading}`}
            className="surface-table__rows automation-center__rows"
          >
            {group.items.map((summary) => {
              const KindIcon = triggerKindIcon(summary.trigger);
              const rowId = `automation-row-${String(summary.id)}`;
              const cells = runStripCells(summary.recentRuns);
              const next = nextRunCell(summary, props.now, props.format);
              const { state, note } = routineStateCell(summary, props.now);
              const projectName = props.projectNames.get(String(summary.projectId)) ?? "Project";
              const sentence =
                summary.trigger.kind === "file-arrival"
                  ? `${routineFileSourceLabel(summary.fileSource)} · ${String(
                      summary.fileSource?.remainingStarts ?? summary.trigger.automaticStartLimit,
                    )} starts remaining`
                  : routineScheduleLabel(summary.trigger, props.format);
              return (
                <li
                  aria-label={summary.displayName}
                  className="surface-table__row automation-row"
                  data-lifecycle={summary.lifecycle}
                  key={String(summary.id)}
                >
                  <OctantButton
                    // Named for the routine alone; what it runs on, how its last
                    // runs went and when it runs next are its description, so a
                    // screen reader hears the name first and the rest after.
                    aria-describedby={`${rowId}-schedule ${rowId}-runs ${rowId}-next ${rowId}-state`}
                    aria-label={summary.displayName}
                    className="surface-table__open surface-table__open--cells automation-row__open"
                    data-automation-row={String(summary.id)}
                    onClick={() => props.onSelect(String(summary.id))}
                    type="button"
                    variant="bare"
                  >
                    <span className="surface-table__lead">
                      <LeadingMark>
                        <KindIcon size={16} />
                      </LeadingMark>
                      <span className="surface-table__text">
                        <span className="oct-row-label surface-table__label">
                          {summary.displayName}
                        </span>
                        <span className="oct-meta surface-table__meta" id={`${rowId}-schedule`}>
                          {`${sentence} · ${projectName}`}
                          {String(summary.hostId) === props.localHostId ? null : (
                            // Only a routine that belongs somewhere else names its
                            // machine; naming every row's would make the machine you
                            // sit at look like one more remote environment.
                            <span className="automation-row__environment">
                              {` · ${props.environmentLabel(String(summary.hostId))}`}
                            </span>
                          )}
                        </span>
                      </span>
                    </span>
                    {cells.length === 0 ? (
                      <span className="oct-meta automation-row__no-runs" id={`${rowId}-runs`}>
                        {/* A computer that sent no history has said nothing
                            about the runs; "No runs yet" is only for none. */}
                        {summary.recentRuns === undefined ? (
                          <EmptyCell spoken={runStripSummary(summary.recentRuns)} />
                        ) : (
                          runStripSummary(summary.recentRuns)
                        )}
                      </span>
                    ) : (
                      <span
                        aria-label={runStripSummary(summary.recentRuns)}
                        className="automation-row__runs"
                        id={`${rowId}-runs`}
                        role="img"
                      >
                        {cells.map((cell, index) => (
                          <span
                            className="automation-row__run"
                            data-tone={cell.tone}
                            // The cells have no identity beyond their place.
                            key={index}
                            {...(cell.lifecycle === undefined || cell.at === undefined
                              ? {}
                              : {
                                  title: `${automationRunStatusLabel(cell.lifecycle)} · ${formatAutomationInstant(cell.at, props.format)}`,
                                })}
                          />
                        ))}
                      </span>
                    )}
                    <span
                      className="surface-table__figure automation-row__next"
                      data-scheduled={next !== undefined}
                      id={`${rowId}-next`}
                    >
                      {next === undefined ? (
                        <EmptyCell spoken="No scheduled time" />
                      ) : (
                        <>
                          <span>{next.time}</span>
                          <span className="oct-meta">{next.due}</span>
                        </>
                      )}
                    </span>
                    {state === undefined ? (
                      <span
                        className="surface-table__state automation-row__state"
                        id={`${rowId}-state`}
                      >
                        <EmptyCell spoken="No result yet" />
                      </span>
                    ) : (
                      <StateCell
                        className="automation-row__state"
                        id={`${rowId}-state`}
                        note={note}
                        state={state}
                      />
                    )}
                  </OctantButton>
                  <span className="automation-row__toggle">
                    {/* Only a routine that is on or paused can be switched: a
                        finished one-time routine or an archived one has
                        nothing to resume, and a stray click must not re-arm
                        it. The switch rests while its command is in flight, so
                        a quick second press cannot send a stale version. */}
                    {summary.lifecycle !== "enabled" && summary.lifecycle !== "paused" ? null : (
                      <OctantSwitch
                        checked={summary.lifecycle === "enabled"}
                        disabled={switching.has(String(summary.id))}
                        label={`${summary.displayName} on`}
                        onCheckedChange={(on) =>
                          void switchRoutine(String(summary.id), () =>
                            props.onRunCommand(
                              summary,
                              on
                                ? {
                                    kind: "resume-automation",
                                    automationId: summary.id,
                                    expectedVersion: summary.version,
                                  }
                                : {
                                    kind: "pause-automation",
                                    automationId: summary.id,
                                    expectedVersion: summary.version,
                                  },
                              on ? "Automation resumed." : "Automation paused.",
                            ),
                          )
                        }
                      />
                    )}
                  </span>
                  <div className="automation-row__menu-wrap">
                    <OctantMenuRoot>
                      <OctantMenuTrigger
                        aria-label={`Actions for ${summary.displayName}`}
                        className="automation-row__menu-toggle"
                      >
                        <Ellipsis aria-hidden="true" size={16} />
                      </OctantMenuTrigger>
                      <OctantMenuPortal>
                        <OctantMenuPositioner align="end">
                          <OctantMenuPopup aria-label={`Actions for ${summary.displayName}`}>
                            <OctantMenuItem onClick={() => props.onSelect(String(summary.id))}>
                              Open details
                            </OctantMenuItem>
                            {(() => {
                              const playbookTarget =
                                props.onOpenPlaybooks === undefined
                                  ? undefined
                                  : resolveAutomationPlaybookTarget(summary, props.coordinators);
                              if (playbookTarget === undefined) return null;
                              return (
                                <OctantMenuItem
                                  onClick={() => {
                                    const row = props.listRef.current?.querySelector<HTMLElement>(
                                      `[data-automation-row="${String(summary.id)}"]`,
                                    );
                                    props.onOpenPlaybooks?.(playbookTarget, row ?? null);
                                  }}
                                >
                                  Playbooks
                                </OctantMenuItem>
                              );
                            })()}
                            {summary.lifecycle === "archived" ? null : (
                              <>
                                <OctantMenuItem
                                  onClick={() =>
                                    void props.onRunCommand(
                                      summary,
                                      {
                                        kind: "run-now-automation",
                                        automationId: summary.id,
                                        expectedVersion: summary.version,
                                        runNowRequestId: props.generateId(),
                                      } as unknown as AutomationClientCommand,
                                      "Run requested.",
                                    )
                                  }
                                >
                                  Run now
                                </OctantMenuItem>
                                <OctantMenuSeparator />
                                <OctantMenuItem
                                  destructive
                                  onClick={() => setArchivingSummary(summary)}
                                >
                                  Archive
                                </OctantMenuItem>
                              </>
                            )}
                          </OctantMenuPopup>
                        </OctantMenuPositioner>
                      </OctantMenuPortal>
                    </OctantMenuRoot>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <OctantDialogPresence>
        {archivingSummary !== undefined ? (
          <OctantConfirmDialog
            confirmLabel="Archive automation"
            destructive
            onCancel={() => setArchivingSummary(undefined)}
            onConfirm={() => {
              const target = archivingSummary;
              setArchivingSummary(undefined);
              void props.onRunCommand(
                target,
                {
                  kind: "archive-automation",
                  automationId: target.id,
                  expectedVersion: target.version,
                },
                "Automation archived.",
              );
            }}
            title={`Archive ${archivingSummary.displayName}?`}
          >
            Archiving stops future runs of {archivingSummary.displayName}. Past runs remain in its
            history.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

/**
 * The routines a list shows, arranged.
 *
 * The include-completed toggle runs first because it answers a different
 * question from the status filter: one is about a one-time routine whose day
 * has passed, the other about how a routine is doing.
 */
function arrangeRoutines(input: {
  readonly summaries: ReadonlyArray<AutomationSummary>;
  readonly arrangement: ListArrangement;
  readonly includeCompleted: boolean;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly environmentLabel: (hostId: string) => string;
}): ReadonlyArray<{
  readonly heading: string;
  readonly items: ReadonlyArray<AutomationSummary>;
}> {
  const visible = input.summaries.filter(
    (summary) => input.includeCompleted || !routineHasCompleted(summary.trigger, summary.nextDueAt),
  );
  const byId = new Map(visible.map((summary) => [String(summary.id), summary]));
  const arranged = arrangeItems(
    visible.map((summary) =>
      arrangeableRoutine(summary, input.projectNames.get(String(summary.projectId))),
    ),
    input.arrangement,
    { environmentLabel: input.environmentLabel },
  );
  return arranged.map((group) => ({
    heading: group.heading,
    items: group.items.flatMap((item) => {
      const summary = byId.get(item.id);
      return summary === undefined ? [] : [summary];
    }),
  }));
}

/**
 * One routine as an arranging view sees it.
 *
 * Shared by the list and the calendar so the status filter means the same
 * thing in both. Two views of one set that disagreed about which routines
 * exist would be two answers to one question.
 */
function arrangeableRoutine(
  summary: AutomationSummary,
  projectName: string | undefined,
): ArrangeableItem {
  return {
    id: String(summary.id),
    hostId: String(summary.hostId),
    name: summary.displayName,
    status: routineListStatus(summary),
    ...(projectName === undefined ? {} : { groupName: projectName }),
    updatedAt: summary.updatedAt,
  };
}

function AutomationDetail(props: {
  /** The model's name where the computer still offers it. */
  readonly modelLabel: (model: {
    readonly providerInstanceId: string;
    readonly modelId: string;
  }) => string | undefined;
  readonly controller: AutomationCenterController;
  readonly format: AutomationFormatOptions;
  readonly generateId: () => string;
  readonly environmentLabel: (hostId: string) => string;
  readonly localHostId?: string;
  readonly narrow: boolean;
  readonly notificationClient?: AutomationNotificationClient;
  readonly onBack: () => void;
  readonly onEdit: (automation: AutomationThreadDefinition) => void;
  readonly onOpenThread?: (target: AutomationThreadTarget & { readonly title: string }) => void;
  readonly coordinators: ReadonlyArray<AutomationCoordinatorOption>;
  readonly onOpenPlaybooks?: (
    target: AutomationCoordinatorOption,
    trigger: HTMLElement | null,
  ) => void;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly webhookDeliveries?: LoadWebhookDeliveries;
}) {
  const { controller } = props;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const archiveButtonRef = useRef<HTMLButtonElement>(null);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const detailReady = controller.detail.status === "ready";

  useEffect(() => {
    if (props.narrow && detailReady) headingRef.current?.focus();
  }, [props.narrow, detailReady]);

  if (controller.detail.status === "loading" || controller.detail.status === "idle") {
    return <OctantEmpty state="loading" title="Loading automation" />;
  }
  if (controller.detail.status === "unavailable") {
    return (
      <OctantEmpty
        action={{ label: "Retry", onClick: controller.retryDetail }}
        message={controller.detail.message}
        role="alert"
        state="disconnected"
        title="This automation is unavailable"
      />
    );
  }

  const automation = controller.detail.automation;
  const runs = controller.detail.runs;
  const latestRun = runs[0];
  const activeRun = runs.find((run) => automationRunIsActive(run.lifecycle));
  const playbookTarget =
    props.onOpenPlaybooks === undefined
      ? undefined
      : resolveAutomationPlaybookTarget(automation, props.coordinators);

  return (
    <section aria-label="Automation details" className="automation-detail">
      <header className="automation-detail__header">
        <h3 className="automation-detail__title" ref={headingRef} tabIndex={-1}>
          {automation.displayName}
        </h3>
        {props.narrow ? (
          <OctantButton onClick={props.onBack} type="button" variant="secondary">
            Back to list
          </OctantButton>
        ) : (
          <OctantButton
            aria-label="Close details"
            onClick={props.onBack}
            size="icon"
            type="button"
            variant="ghost"
          >
            <X aria-hidden="true" size={16} />
          </OctantButton>
        )}
      </header>

      <p className="automation-detail__state">
        <span data-lifecycle={automation.lifecycle}>
          {automationLifecycleLabel(automation.lifecycle)}
        </span>
        <span>
          {automation.trigger.kind === "file-arrival"
            ? "Runs on settled file changes"
            : automation.trigger.kind === "integration-event"
              ? "Runs when an event arrives"
              : automation.trigger.kind === "thread-finished"
                ? `Runs once when the watched thread ${threadWaitPhrase(automation.trigger.condition)}`
                : automation.nextDueAt === null
                  ? "Not scheduled"
                  : `Next run: ${automationNextRunLabel(automation.nextDueAt, props.format)}${
                      // A schedule kept in another zone says its own time under
                      // Setup, so this one says whose time it is.
                      automation.trigger.kind === "weekly-local" &&
                      automation.trigger.timeZone !== (props.format.timeZone ?? viewerTimeZone())
                        ? " your time"
                        : ""
                    }`}
        </span>
      </p>
      {automation.blockedReason === undefined ? null : (
        <p className="automation-detail__blocked" role="status">
          {automationBlockedMessage(automation, runs)}
        </p>
      )}
      {activeRun?.lifecycle !== "awaiting-confirmation" ? null : (
        <p className="automation-detail__blocked" role="status">
          This run is waiting for your confirmation before starting because its provider does not
          support unattended runs on a personal sign-in. Confirm with Send now to start it
          interactively, or switch the provider to an API key or Agent Platform in Settings for
          unattended runs.
        </p>
      )}

      {/* What a person opens an automation for stands first; Archive ends it, so
          it stands last and quiet. */}
      <div className="automation-detail__actions">
        {activeRun?.lifecycle === "awaiting-confirmation" ? (
          <OctantButton
            onClick={() =>
              void controller.execute(
                {
                  kind: "confirm-automation-run",
                  automationId: automation.id,
                  expectedVersion: automation.version,
                  runId: activeRun.id,
                  expectedRunVersion: activeRun.version,
                },
                "Run confirmed.",
              )
            }
            type="button"
          >
            Send now
          </OctantButton>
        ) : null}
        {automation.lifecycle === "archived" ? null : (
          <OctantButton
            onClick={() =>
              void controller.execute(
                {
                  kind: "run-now-automation",
                  automationId: automation.id,
                  expectedVersion: automation.version,
                  runNowRequestId: props.generateId(),
                } as unknown as AutomationClientCommand,
                "Run requested.",
              )
            }
            type="button"
            variant="secondary"
          >
            Run now
          </OctantButton>
        )}
        <OctantButton onClick={() => props.onEdit(automation)} type="button" variant="secondary">
          Edit
        </OctantButton>
        {playbookTarget === undefined ? null : (
          <OctantButton
            onClick={(event) => props.onOpenPlaybooks?.(playbookTarget, event.currentTarget)}
            type="button"
            variant="secondary"
          >
            Playbooks
          </OctantButton>
        )}
        {automation.lifecycle === "enabled" ? (
          <OctantButton
            onClick={() =>
              void controller.execute(
                {
                  kind: "pause-automation",
                  automationId: automation.id,
                  expectedVersion: automation.version,
                },
                "Automation paused.",
              )
            }
            type="button"
            variant="secondary"
          >
            Pause
          </OctantButton>
        ) : automation.lifecycle === "paused" ? (
          <OctantButton
            onClick={() =>
              void controller.execute(
                {
                  kind: "resume-automation",
                  automationId: automation.id,
                  expectedVersion: automation.version,
                },
                "Automation resumed.",
              )
            }
            type="button"
            variant="secondary"
          >
            Resume
          </OctantButton>
        ) : null}
        {activeRun === undefined ? null : (
          <OctantButton
            onClick={() =>
              void controller.execute(
                {
                  kind: "cancel-current-automation-run",
                  automationId: automation.id,
                  expectedVersion: automation.version,
                  runId: activeRun.id,
                  cancelRunRequestId: props.generateId(),
                  expectedRunVersion: activeRun.version,
                } as unknown as AutomationClientCommand,
                "Run cancellation requested.",
              )
            }
            type="button"
            variant="secondary"
          >
            Cancel current run
          </OctantButton>
        )}
        {automation.lifecycle === "archived" ? null : (
          <OctantButton
            onClick={() => setConfirmingArchive(true)}
            ref={archiveButtonRef}
            type="button"
            className="automation-detail__archive"
            variant="ghost"
          >
            Archive
          </OctantButton>
        )}
      </div>

      {automation.trigger.kind === "file-arrival" ? (
        <AutomationFileSourceStatus
          automation={automation}
          source={controller.detail.fileSource}
          execute={controller.execute}
          refresh={controller.retryDetail}
        />
      ) : null}

      {automation.trigger.kind === "integration-event" ? (
        <AutomationEventSourceStatus
          automation={automation}
          source={controller.detail.eventSource}
          {...(controller.detail.eventSourceNotRun === undefined
            ? {}
            : { notRun: controller.detail.eventSourceNotRun })}
          {...(props.webhookDeliveries === undefined
            ? {}
            : { webhookDeliveries: props.webhookDeliveries })}
          execute={controller.execute}
          format={props.format}
          refresh={controller.retryDetail}
        />
      ) : null}

      {controller.detail.finishWait === undefined
        ? null
        : (() => {
            const wait = controller.detail.finishWait;
            return (
              <div className="automation-detail__blocked" role="status">
                <p>{automationFinishWaitSummary(wait, props.format)}</p>
                {wait.state === "missed" || wait.state === "armed" ? (
                  <div className="automation-detail__actions">
                    {wait.state === "missed" ? (
                      <OctantButton
                        onClick={() =>
                          void controller.execute(
                            {
                              kind: "run-missed-finish-wait",
                              automationId: automation.id,
                              expectedVersion: automation.version,
                              waitId: wait.waitId,
                              runNowRequestId: props.generateId() as never,
                            },
                            "Run requested.",
                          )
                        }
                        type="button"
                        variant="solid"
                      >
                        Run now
                      </OctantButton>
                    ) : null}
                    <OctantButton
                      onClick={() =>
                        void controller.execute(
                          {
                            kind: "cancel-finish-wait",
                            automationId: automation.id,
                            expectedVersion: automation.version,
                            waitId: wait.waitId,
                          },
                          "Thread wait cancelled.",
                        )
                      }
                      type="button"
                      variant="secondary"
                    >
                      Cancel wait
                    </OctantButton>
                  </div>
                ) : null}
              </div>
            );
          })()}

      <PageSection label="Setup">
        <dl className="automation-detail__facts">
          {/* Its events, or its folder, have a part of their own above. */}
          {automation.trigger.kind === "integration-event" ? null : (
            <div>
              <dt>Schedule</dt>
              <dd>{automationTriggerSummary(automation.trigger, props.format)}</dd>
            </div>
          )}
          <div>
            <dt>Runs in</dt>
            <dd>
              {[
                props.projectNames.get(String(automation.projectId)) ?? "Project",
                String(automation.hostId) === props.localHostId
                  ? "This computer"
                  : props.environmentLabel(String(automation.hostId)),
              ].join(" · ")}
            </dd>
          </div>
          {automation.playbookName === undefined ? null : (
            <div>
              <dt>Playbook</dt>
              <dd>{`Starts ${automation.playbookName} before each run`}</dd>
            </div>
          )}
          <div>
            <dt>Model</dt>
            <dd>
              {props.modelLabel(automation.executionProfile) ??
                String(automation.executionProfile.modelId)}
            </dd>
          </div>
          <div>
            <dt>Access</dt>
            <dd>{runAccessLabel(automation)}</dd>
          </div>
          <div>
            <dt>Run confirmation</dt>
            <dd>
              {automation.deliveryTarget.summary}
              <span className="automation-detail__confirmed">
                {` Confirmed ${formatAutomationInstant(
                  automation.deliveryTarget.confirmedAt,
                  props.format,
                )}`}
              </span>
            </dd>
          </div>
          {latestRun === undefined ? null : (
            <div>
              <dt>Latest run</dt>
              <dd>
                {`${automationRunStatusLabel(latestRun.lifecycle)} · ${formatAutomationInstant(
                  latestRun.claimedAt,
                  props.format,
                )}`}
                {latestRun.reportedResult === undefined
                  ? null
                  : ` · ${automationRunResultLabel(latestRun.reportedResult.outcome)}`}
                <ThreadLink
                  automationName={automation.displayName}
                  {...(props.onOpenThread === undefined
                    ? {}
                    : { onOpenThread: props.onOpenThread })}
                  run={latestRun}
                />
              </dd>
            </div>
          )}
        </dl>
      </PageSection>

      <OctantCollapsible
        chevron="end"
        className="automation-detail__advanced"
        summary={<span>Advanced</span>}
      >
        <dl className="automation-detail__facts">
          <div>
            <dt>May use</dt>
            <dd>{receiptCapabilitiesText(automation.authorityProfile.effective)}</dd>
          </div>
          {routineMissedRunsApply(automation.trigger) ? (
            <div>
              <dt>Missed runs</dt>
              <dd>{automationMissedRunPolicyLabel(automation.missedRunPolicy)}</dd>
            </div>
          ) : null}
        </dl>
      </OctantCollapsible>

      <OctantCollapsible
        chevron="end"
        className="automation-detail__history"
        onToggle={(event) => {
          if (event.currentTarget.open && controller.history.status === "collapsed") {
            void controller.expandHistory();
          }
        }}
        summary={<span>Run history</span>}
      >
        <AutomationHistoryBody
          automation={automation}
          automationName={automation.displayName}
          controller={controller}
          generateId={props.generateId}
          format={props.format}
          {...(props.notificationClient === undefined
            ? {}
            : { notificationClient: props.notificationClient })}
          {...(props.onOpenThread === undefined ? {} : { onOpenThread: props.onOpenThread })}
        />
      </OctantCollapsible>
      <OctantDialogPresence>
        {confirmingArchive ? (
          <OctantConfirmDialog
            confirmLabel="Archive automation"
            destructive
            onCancel={() => setConfirmingArchive(false)}
            onConfirm={() => {
              setConfirmingArchive(false);
              void controller.execute(
                {
                  kind: "archive-automation",
                  automationId: automation.id,
                  expectedVersion: automation.version,
                },
                "Automation archived.",
              );
            }}
            restoreFocus={archiveButtonRef}
            title={`Archive ${automation.displayName}?`}
          >
            Archiving stops future runs of {automation.displayName}. Past runs remain in its
            history.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </section>
  );
}

function AutomationHistoryBody(props: {
  readonly automation: AutomationThreadDefinition;
  readonly automationName: string;
  readonly controller: AutomationCenterController;
  readonly format: AutomationFormatOptions;
  readonly generateId: () => string;
  readonly notificationClient?: AutomationNotificationClient;
  readonly onOpenThread?: (target: AutomationThreadTarget & { readonly title: string }) => void;
}) {
  const { controller } = props;
  const [receiptsByRun, setReceiptsByRun] = useState<
    ReadonlyMap<string, ReadonlyArray<AutomationNotificationDeliveryReceipt>>
  >(new Map());

  useEffect(() => {
    if (props.notificationClient === undefined) return;
    if (controller.history.status !== "ready") return;
    let cancelled = false;
    void props.notificationClient
      .deliveries({
        automationId: String(props.automation.id),
        projectId: String(props.automation.projectId),
      })
      .then((query) => {
        if (cancelled) return;
        const next = new Map<string, AutomationNotificationDeliveryReceipt[]>();
        for (const receipt of query.receipts) {
          const key = String(receipt.runId);
          const existing = next.get(key) ?? [];
          existing.push(receipt);
          next.set(key, existing);
        }
        setReceiptsByRun(next);
      })
      .catch(() => {
        if (!cancelled) setReceiptsByRun(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [
    controller.history.status,
    props.automation.id,
    props.automation.projectId,
    props.notificationClient,
  ]);

  if (controller.history.status === "collapsed" || controller.history.status === "loading") {
    return <p role="status">Loading run history…</p>;
  }
  if (controller.history.status === "unavailable") {
    return (
      <OctantAlert tone="warning">
        <p>{controller.history.message}</p>
        <OctantButton
          onClick={() => void controller.expandHistory()}
          type="button"
          variant="secondary"
        >
          Retry history
        </OctantButton>
      </OctantAlert>
    );
  }
  if (controller.history.runs.length === 0) {
    return <p role="status">This automation has not run yet.</p>;
  }
  return (
    <>
      <ul aria-label="Run history" className="automation-history">
        {controller.history.runs.map((run) => {
          const delivery = receiptsByRun.get(String(run.id))?.[0];
          return (
            <li className="automation-history__entry" key={String(run.id)}>
              <span className="automation-history__status" data-run-lifecycle={run.lifecycle}>
                <StatusMark state={AUTOMATION_RUN_PRESENTATION[run.lifecycle]} />
                {automationRunStatusLabel(run.lifecycle)}
              </span>
              <span className="automation-history__time">
                {formatAutomationInstant(run.claimedAt, props.format)}
              </span>
              <span className="automation-history__occurrence">
                {run.occurrence.kind === "manual"
                  ? run.occurrence.retryOfRunId === undefined
                    ? "Manual run"
                    : "Retry"
                  : run.occurrence.kind === "file-arrival"
                    ? "File arrival"
                    : "Scheduled run"}
              </span>
              <ThreadLink
                automationName={props.automationName}
                {...(props.onOpenThread === undefined ? {} : { onOpenThread: props.onOpenThread })}
                run={run}
              />
              {run.failure === undefined ? null : (
                <span className="automation-history__failure">{run.failure.message}</span>
              )}
              {run.reportedResult === undefined ? null : (
                <span
                  className="automation-history__result"
                  data-run-result={run.reportedResult.outcome}
                >
                  {`${automationRunResultLabel(run.reportedResult.outcome)}. ${run.reportedResult.summary}`}
                </span>
              )}
              {delivery === undefined ? null : (
                <span
                  className="automation-history__delivery"
                  data-delivery-outcome={delivery.outcome}
                >
                  {deliveryOutcomeLabel(delivery)}
                </span>
              )}
              {props.automation.lifecycle === "enabled" &&
              props.automation.targetPolicy === "new-thread" &&
              ["failed", "interrupted", "cancelled"].includes(run.lifecycle) &&
              run.definitionSnapshot.definitionRevision === props.automation.definitionRevision ? (
                <OctantButton
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    void controller.execute(
                      {
                        kind: "run-now-automation",
                        automationId: props.automation.id,
                        expectedVersion: props.automation.version,
                        retryRunId: run.id,
                        runNowRequestId: props.generateId(),
                      } as AutomationClientCommand,
                      "Retry requested as a new run.",
                    )
                  }
                >
                  Retry run
                </OctantButton>
              ) : null}
            </li>
          );
        })}
      </ul>
      {controller.history.nextCursor === undefined ? null : (
        <OctantButton
          disabled={controller.history.loadingMore}
          onClick={() => void controller.loadMoreHistory()}
          type="button"
          variant="secondary"
        >
          Load more runs
        </OctantButton>
      )}
    </>
  );
}

/** What became of the notification about a run, in one plain sentence. */
function deliveryOutcomeLabel(receipt: AutomationNotificationDeliveryReceipt): string {
  if (receipt.outcome === "delivered") return "Notification sent";
  if (receipt.outcome === "failed" || receipt.outcome === "exhausted") {
    return receipt.failureCategory === "provider-unavailable"
      ? "Notification not sent: its service is not set up"
      : "Notification could not be sent";
  }
  return "No notification sent";
}

/** The access each run has: a level of its own, the Project's, or its thread's. */
function runAccessLabel(automation: AutomationThreadDefinition): string {
  if (automation.mode === THREAD_ROUTE.text) return "No files, commands or Git";
  const { shown, options } = automationRunLevelChoices(
    automation.targetPolicy,
    automationStoredRunLevel(automation),
  );
  return options.find((option) => option.id === shown)?.label ?? "";
}

function ThreadLink(props: {
  readonly automationName: string;
  readonly onOpenThread?: (target: AutomationThreadTarget & { readonly title: string }) => void;
  readonly run: AutomationRun;
}) {
  const target = automationRunThreadTarget(props.run);
  if (target === undefined || props.onOpenThread === undefined) return null;
  const openThread = props.onOpenThread;
  return (
    <OctantButton
      className="automation-history__thread"
      onClick={() => openThread({ ...target, title: props.automationName })}
      type="button"
      variant="ghost"
    >
      Open thread
    </OctantButton>
  );
}

export type { AutomationThreadDefinition };

/** What starts the routine, as the mark leading its row: a time, an event, or files. */
function triggerKindIcon(trigger: AutomationSummary["trigger"]): IconComponent {
  if (trigger.kind === "integration-event") return Webhook;
  if (trigger.kind === "file-arrival") return FolderInput;
  if (trigger.kind === "thread-finished") return CalendarClock;
  return trigger.kind === "once" ? CalendarClock : History;
}
