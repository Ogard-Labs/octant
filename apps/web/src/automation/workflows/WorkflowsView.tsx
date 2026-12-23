import type { AutomationClient } from "@octant/client-runtime";
import "../../styles/workflows.css";
import type { ScriptedWorkflowClient } from "@octant/client-runtime/scripted-workflow-client";
import {
  decodeScriptedWorkflowRouteCommand,
  SCRIPTED_WORKFLOW_RUN_STATUSES,
  type ScriptedWorkflowRouteButton,
  type ScriptedWorkflowRouteChoices,
  type ScriptedWorkflowRouteDefinitionAnswer,
  type ScriptedWorkflowRouteRevisionAnswer,
  type ScriptedWorkflowRouteRunStatus,
} from "@octant/contracts/scripted-workflow-routes";
import type { HostPlatform } from "@octant/contracts/host";
import type { ShellSettings } from "@octant/contracts";
import { RUN_STATUS_PRESENTATION } from "@octant/theme/work-presentation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantEmpty } from "../../ui/base/OctantEmpty";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import {
  OctantTabs,
  OctantTabsList,
  OctantTabsPanel,
  OctantTabsTab,
} from "../../ui/base/OctantTabs";
import { ArrowLeft, Network } from "../../ui/icons";
import type { AutomationThreadTarget } from "../automationCenterModel";
import { useWorkflowsController, type WorkflowsCommandDraft } from "./useWorkflowsController";
import { WorkflowDefinitions } from "./WorkflowDefinitions";
import type {
  WorkflowCommandOutcome,
  WorkflowFoundRun,
  WorkflowOfferedModel,
  WorkflowsLoad,
} from "./workflowLoads";
import type { WorkflowRunTarget } from "./workflowRunsAccess";
import { workflowCommandConfirmationAnswer } from "./workflowRunLabel";
import { WorkflowReauthorizeSheet } from "./WorkflowReauthorizeSheet";
import { WorkflowReviewSheet, type WorkflowReviewSheetProps } from "./WorkflowReviewSheet";
import { WorkflowRunDetail } from "./WorkflowRunDetail";
import { WorkflowRunList } from "./WorkflowRunList";
import { WorkflowStartDialog } from "./WorkflowStartDialog";

/**
 * The Workflows page: a Project's runs and its workflow files. Everything the
 * page sends goes through the controller; buttons come from what the host
 * says a run admits, and the sheets send the digests they showed.
 */

export interface WorkflowsViewProject {
  readonly projectId: string;
  readonly name: string;
  readonly mode: "work" | "code";
}

export interface WorkflowsViewProps {
  readonly client: ScriptedWorkflowClient;
  readonly triggerClient?: Pick<AutomationClient, "eventSources" | "listFinishWaitTargets">;
  readonly projects: ReadonlyArray<WorkflowsViewProject>;
  readonly offered: ReadonlyArray<WorkflowOfferedModel>;
  readonly settings: Pick<ShellSettings, "workflowsEnabled" | "workflowAgentTurnsPerRunLimit">;
  readonly platform: HostPlatform | undefined;
  /** Keys `${mode}:${threadId}` of threads with a request waiting for the person. */
  readonly threadsAwaitingPerson: ReadonlySet<string>;
  readonly focusRun?: WorkflowRunTarget;
  readonly onOpenThread: (target: AutomationThreadTarget & { readonly title: string }) => void;
  readonly onOpenSettings: (target: "workflows-switch" | "workflow-limits") => void;
  readonly narrow?: boolean;
  readonly now?: () => number;
  readonly generateId?: () => string;
}

type Tab = "runs" | "definitions";

const INVALID_COMMAND: WorkflowCommandOutcome = { status: "refused", reason: "invalid-command" };
const DONE: WorkflowCommandOutcome = { status: "done" };

/**
 * Brands the ids of a command the page builds from the host's own answers.
 * A value the host would refuse as malformed never leaves the page.
 */
function commandDraft(input: Readonly<Record<string, unknown>>): WorkflowsCommandDraft | undefined {
  try {
    if (
      input.kind === "change-triggers" ||
      input.kind === "repair-triggers" ||
      input.kind === "control-trigger"
    ) {
      const command = decodeScriptedWorkflowRouteCommand(input);
      return command.kind === input.kind ? command : undefined;
    }
    const decoded = decodeScriptedWorkflowRouteCommand({ ...input, commandId: "draft" });
    if (!("commandId" in decoded)) return undefined;
    const { commandId: _commandId, ...draft } = decoded;
    return draft;
  } catch {
    return undefined;
  }
}

export function WorkflowsView(props: WorkflowsViewProps) {
  if (props.platform === "win32") {
    return (
      <div className="workflows">
        <div className="surface-page-empty">
          <OctantEmpty
            layout="line"
            detail="Workflows run on macOS and Linux for now."
            title="Workflows are not supported on Windows yet."
          />
        </div>
      </div>
    );
  }
  return <WorkflowsPage {...props} />;
}

function WorkflowsPage(props: WorkflowsViewProps) {
  const now = props.now?.() ?? Date.now();
  const [projectId, setProjectId] = useState<string | undefined>(
    props.focusRun?.projectId ?? props.projects[0]?.projectId,
  );
  const [tab, setTab] = useState<Tab>("runs");
  const controller = useWorkflowsController({
    client: props.client,
    projectId,
    ...(props.generateId === undefined ? {} : { generateId: props.generateId }),
  });
  const { selectRun } = controller;

  // A run the shell asks for opens once per request, on its own Project.
  const focusKey =
    props.focusRun === undefined
      ? undefined
      : `${props.focusRun.projectId}:${props.focusRun.runId}`;
  const focused = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (props.focusRun === undefined || focusKey === focused.current) return;
    focused.current = focusKey;
    setProjectId(props.focusRun.projectId);
    setTab("runs");
    selectRun(props.focusRun.runId);
  }, [focusKey, props.focusRun, selectRun]);

  const [review, setReview] = useState<
    | {
        readonly name: string;
        readonly triggersOnly: boolean;
        readonly choices: ScriptedWorkflowRouteChoices | undefined;
        readonly read: WorkflowsLoad<ScriptedWorkflowRouteDefinitionAnswer>;
      }
    | undefined
  >(undefined);
  const reviewSeq = useRef(0);
  const [start, setStart] = useState<
    { readonly name: string; readonly inputSchema: unknown } | undefined
  >(undefined);
  const [reauthorize, setReauthorize] = useState<
    | {
        readonly runId: string;
        readonly read: WorkflowsLoad<ScriptedWorkflowRouteRevisionAnswer>;
      }
    | undefined
  >(undefined);

  const projectNames = new Map(props.projects.map((project) => [project.projectId, project.name]));
  const found = controller.run?.status === "ready" ? controller.run.value : undefined;

  const send = (input: Readonly<Record<string, unknown>>): Promise<WorkflowCommandOutcome> => {
    const draft = commandDraft(input);
    return draft === undefined ? Promise.resolve(INVALID_COMMAND) : controller.command(draft);
  };

  const changeProject = (next: string) => {
    if (next === projectId) return;
    setProjectId(next);
    selectRun(undefined);
    controller.setRunFilter({});
    setReview(undefined);
  };

  const readReview = (
    name: string,
    choices: ScriptedWorkflowRouteChoices | undefined,
    triggersOnly = false,
  ): void => {
    reviewSeq.current += 1;
    const seq = reviewSeq.current;
    setReview({ name, choices, triggersOnly, read: { status: "loading" } });
    void controller.readDefinition(name, choices).then((read) => {
      // A read a newer one replaced answers nothing; the newer one is awaited.
      if (seq !== reviewSeq.current || read.status === "loading") return;
      setReview((current) => (current?.name === name ? { ...current, read } : current));
    });
  };

  const closeReview = () => {
    reviewSeq.current += 1;
    setReview(undefined);
  };

  const enable: WorkflowReviewSheetProps["onEnable"] = async (reviewed) => {
    if (review === undefined || review.choices === undefined || projectId === undefined) {
      return INVALID_COMMAND;
    }
    const outcome = await send({
      kind: "enable",
      projectId,
      name: review.name,
      ...reviewed,
      choices: review.choices,
    });
    if (outcome.status === "done") closeReview();
    return outcome;
  };

  const changeTriggers = async (
    fields: Readonly<Record<string, unknown>>,
  ): Promise<WorkflowCommandOutcome> => {
    if (review === undefined || projectId === undefined) return INVALID_COMMAND;
    return send({ ...fields, projectId, name: review.name });
  };

  const openStart = async (name: string): Promise<void> => {
    const read = await controller.readDefinition(name);
    const answer = read.status === "ready" ? read.value : undefined;
    // A saved action may have changed or disappeared since Enable. Start
    // always uses the reviewed revision, including its input schema.
    const declaration = answer?.status === "found" ? answer.enabled?.declaration : undefined;
    const inputSchema =
      typeof declaration === "object" && declaration !== null && "input" in declaration
        ? declaration.input
        : undefined;
    setStart({ name, inputSchema });
  };

  const openReauthorize = (runId: string) => {
    setReauthorize({ runId, read: { status: "loading" } });
    void controller.readRevision(runId).then((read) => {
      setReauthorize((current) => (current?.runId === runId ? { runId, read } : current));
    });
  };

  const onButton = async (button: ScriptedWorkflowRouteButton): Promise<WorkflowCommandOutcome> => {
    if (found === undefined) return INVALID_COMMAND;
    const { run } = found;
    if (button === "reauthorize") {
      openReauthorize(run.runId);
      return DONE;
    }
    if (button === "cancel") return send({ kind: "cancel", runId: run.runId });
    // The pause the person saw: a button answers that pause or none.
    if (run.pause === undefined) return { status: "refused", reason: "stale-pause" };
    return send({ kind: button, runId: run.runId, pausedAt: run.pause.version });
  };

  const reauthorizeRun = async (reviewed: {
    readonly revisionId: string;
    readonly factsDigest: string;
  }): Promise<WorkflowCommandOutcome> => {
    if (found === undefined) return INVALID_COMMAND;
    const { run } = found;
    // The host fences a reauthorize on the pause unless the run is revoked.
    const pausedAt =
      run.overlay !== "revoked" && run.pause !== undefined ? run.pause.version : undefined;
    const outcome = await send({
      kind: "reauthorize",
      runId: run.runId,
      ...reviewed,
      ...(pausedAt === undefined ? {} : { pausedAt }),
    });
    if (outcome.status === "done") setReauthorize(undefined);
    return outcome;
  };

  const refusedUnavailable =
    (controller.runs.status === "refused" && controller.runs.reason === "workflows-unavailable") ||
    (controller.definitions.status === "refused" &&
      controller.definitions.reason === "workflows-unavailable");
  const noProjects = props.projects.length === 0;
  const runsEmpty =
    controller.runs.status === "ready" &&
    controller.runs.value.items.length === 0 &&
    controller.runsLeftOut === undefined;
  const filtered =
    controller.runFilter.workflow !== undefined || controller.runFilter.status !== undefined;
  const filesEmpty =
    controller.definitions.status === "ready" &&
    controller.definitionsLeftOut === undefined &&
    (controller.definitions.value.status !== "page" ||
      controller.definitions.value.items.length === 0);
  const nothingYet = runsEmpty && !filtered && filesEmpty;

  const hasMoreDefinitions =
    controller.definitions.status === "ready" &&
    controller.definitions.value.status === "page" &&
    controller.definitions.value.next !== undefined;

  const runItems = controller.runs.status === "ready" ? controller.runs.value.items : [];
  const workflowNames = [...new Set(runItems.map((run) => run.workflow))];
  if (
    controller.runFilter.workflow !== undefined &&
    !workflowNames.includes(controller.runFilter.workflow)
  ) {
    workflowNames.push(controller.runFilter.workflow);
  }

  const loaded =
    controller.runs.status !== "loading" && controller.definitions.status !== "loading";
  const openSwitch = () => props.onOpenSettings("workflows-switch");
  // An empty page says Workflows is off in its own sentence and carries the
  // way to the switch as its one button, so the notice only stands over rows.
  const offNotice =
    !props.settings.workflowsEnabled &&
    (noProjects || refusedUnavailable || (loaded && !nothingYet));

  const projectSelect = (
    <OctantSelectField
      aria-label="Project"
      onValueChange={changeProject}
      options={props.projects.map((project) => ({
        id: project.projectId,
        label: project.name,
      }))}
      {...(projectId === undefined ? {} : { value: projectId })}
    />
  );

  return (
    <div
      className="workflows"
      // The visual check waits for this: the first reads of the runs and the
      // files have landed, so a picture shows rows or an empty state.
      data-ready={loaded}
      data-narrow={props.narrow === true}
    >
      {offNotice ? (
        <OctantAlert
          action={
            <OctantButton onClick={openSwitch} size="sm" type="button" variant="outline">
              Open Settings
            </OctantButton>
          }
          tone="warning"
        >
          Workflows is off. Runs stay readable, and running ones show Suspended until you turn it on
          in Settings.
        </OctantAlert>
      ) : null}

      {noProjects ? (
        <div className="surface-page-empty">
          <OctantEmpty
            layout="line"
            detail="Workflows belong to a Work or Code Project. Add one first."
            title="No Projects"
          />
        </div>
      ) : refusedUnavailable ? (
        <div className="surface-page-empty">
          <OctantEmpty
            layout="line"
            detail="This computer has not started the workflow runtime. Try again in a moment."
            title="Workflows is not running yet."
          />
        </div>
      ) : nothingYet ? (
        <>
          {props.projects.length > 1 ? (
            <div className="workflows__toolbar">{projectSelect}</div>
          ) : null}
          <div className="surface-page-empty">
            <OctantEmpty
              layout="line"
              {...(props.settings.workflowsEnabled
                ? {
                    detail:
                      "Put a workflow file in the Project's workflows folder and it will be listed here.",
                  }
                : {
                    detail:
                      "Turn Workflows on in Settings, then put a workflow file in the Project's workflows folder.",
                    action: (
                      <OctantButton onClick={openSwitch} type="button" variant="outline">
                        Open Settings
                      </OctantButton>
                    ),
                  })}
              icon={<Network size={20} />}
              title="No workflows yet"
            />
          </div>
        </>
      ) : (
        <OctantTabs
          className="workflows__tabs"
          onValueChange={(value) => {
            if (value === "runs" || value === "definitions") setTab(value);
          }}
          value={tab}
        >
          <div className="workflows__toolbar">
            <OctantTabsList aria-label="Workflows sections">
              <OctantTabsTab value="runs">Runs</OctantTabsTab>
              <OctantTabsTab value="definitions">Definitions</OctantTabsTab>
            </OctantTabsList>
            {projectSelect}
          </div>
          <OctantTabsPanel className="workflows__panel" value="runs">
            <RunsTab
              controller={controller}
              found={found}
              narrow={props.narrow === true}
              now={now}
              onButton={onButton}
              onOpenLimits={() => props.onOpenSettings("workflow-limits")}
              onOpenThread={props.onOpenThread}
              projectNames={projectNames}
              threadsAwaitingPerson={props.threadsAwaitingPerson}
              workflowNames={workflowNames}
              send={send}
            />
          </OctantTabsPanel>
          <OctantTabsPanel className="workflows__panel" value="definitions">
            {controller.definitions.status === "ready" ? (
              <WorkflowDefinitions
                answer={controller.definitions.value}
                hasMore={hasMoreDefinitions}
                loadingMore={controller.loadingMoreDefinitions}
                loadMoreFailure={controller.loadMoreDefinitionsFailure}
                leftOut={controller.definitionsLeftOut}
                onDisable={(name) => send({ kind: "disable", projectId, name })}
                onLoadMore={controller.loadMoreDefinitions}
                onReview={(name) => readReview(name, undefined)}
                onTriggers={(name) => readReview(name, undefined, true)}
                onStart={(name) => void openStart(name)}
              />
            ) : (
              <LoadNote load={controller.definitions} what="the workflow files" />
            )}
          </OctantTabsPanel>
        </OctantTabs>
      )}

      <WorkflowReviewSheet
        key={review?.name === undefined ? "closed" : JSON.stringify([projectId, review.name])}
        agentTurnLimit={props.settings.workflowAgentTurnsPerRunLimit}
        choices={review?.choices}
        offered={props.offered.filter((model) => model.projectId === projectId)}
        onChoicesChange={(choices) => {
          if (review !== undefined) readReview(review.name, choices, review.triggersOnly);
        }}
        onClose={closeReview}
        onEnable={enable}
        triggersOnly={review?.triggersOnly === true}
        onChangeTriggers={(reviewed) => changeTriggers({ kind: "change-triggers", ...reviewed })}
        onRepairTriggers={(expectedGeneration) =>
          changeTriggers({ kind: "repair-triggers", expectedGeneration })
        }
        onControlTrigger={(control) => changeTriggers({ kind: "control-trigger", control })}
        {...(props.triggerClient === undefined ? {} : { triggerClient: props.triggerClient })}
        open={review !== undefined}
        read={review?.read ?? { status: "loading" }}
      />
      <WorkflowReauthorizeSheet
        offered={props.offered.filter((model) => model.projectId === projectId)}
        onClose={() => setReauthorize(undefined)}
        onReauthorize={reauthorizeRun}
        open={reauthorize !== undefined}
        read={reauthorize?.read ?? { status: "loading" }}
      />
      {start === undefined ? null : (
        <WorkflowStartDialog
          inputSchema={start.inputSchema}
          name={start.name}
          onClose={() => setStart(undefined)}
          onStart={(input) => send({ kind: "start", projectId, name: start.name, input })}
          open
        />
      )}
    </div>
  );
}

function LoadNote(props: { readonly load: WorkflowsLoad<unknown>; readonly what: string }) {
  const { load } = props;
  if (load.status === "loading") {
    return (
      <p className="workflows__note" role="status">
        {`Reading ${props.what}.`}
      </p>
    );
  }
  if (load.status === "refused") {
    return (
      <OctantAlert tone="warning">
        {load.message ?? `This computer refused to read ${props.what}.`}
      </OctantAlert>
    );
  }
  if (load.status === "failed") return <OctantAlert tone="danger">{load.message}</OctantAlert>;
  return null;
}

type Controller = ReturnType<typeof useWorkflowsController>;

function RunsTab(props: {
  readonly controller: Controller;
  readonly found: WorkflowFoundRun | undefined;
  readonly narrow: boolean;
  readonly now: number;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly threadsAwaitingPerson: ReadonlySet<string>;
  readonly workflowNames: ReadonlyArray<string>;
  readonly onButton: (button: ScriptedWorkflowRouteButton) => Promise<WorkflowCommandOutcome>;
  readonly onOpenLimits: () => void;
  readonly onOpenThread: WorkflowsViewProps["onOpenThread"];
  readonly send: (input: Readonly<Record<string, unknown>>) => Promise<WorkflowCommandOutcome>;
}) {
  const { controller, found } = props;
  const detailOpen = controller.selectedRunId !== undefined;
  const hideList = props.narrow && detailOpen;
  const bodyRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<{ readonly runId: string | undefined } | undefined>(undefined);

  // Check before removal, while the browser still knows which control had focus.
  // A resize can remove the whole list. A poll can remove just one row.
  const rememberFocus = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    return () => {
      if (node.contains(node.ownerDocument.activeElement)) {
        pendingFocus.current ??= { runId: node.dataset.returnToRun };
      }
    };
  }, []);

  useLayoutEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = undefined;
    const body = bodyRef.current;
    if (!target || !body) return;
    if (hideList) {
      body.querySelector<HTMLButtonElement>(".workflows__back")?.focus();
      return;
    }
    const row = Array.from(body.querySelectorAll<HTMLButtonElement>("[data-workflow-run]")).find(
      (button) => button.dataset.workflowRun === target.runId,
    );
    (row ?? body.querySelector<HTMLElement>('[role="combobox"]'))?.focus();
  }, [hideList, controller.runs]);

  return (
    <div
      className="workflows__body"
      data-detail-open={detailOpen}
      data-narrow={props.narrow}
      ref={bodyRef}
    >
      {hideList ? null : (
        <div className="workflows__list-pane" ref={rememberFocus}>
          <div className="workflows__filters">
            <OctantSelectField
              aria-label="Workflow"
              onValueChange={(workflow) => {
                const { status } = controller.runFilter;
                controller.setRunFilter({
                  ...(workflow === "" ? {} : { workflow }),
                  ...(status === undefined ? {} : { status }),
                });
              }}
              options={[
                { id: "", label: "All workflows" },
                ...props.workflowNames.map((name) => ({ id: name, label: name })),
              ]}
              value={controller.runFilter.workflow ?? ""}
            />
            <OctantSelectField
              aria-label="Status"
              onValueChange={(status) => {
                const next = SCRIPTED_WORKFLOW_RUN_STATUSES.find((value) => value === status);
                const { workflow } = controller.runFilter;
                controller.setRunFilter({
                  ...(workflow === undefined ? {} : { workflow }),
                  ...(next === undefined ? {} : { status: next }),
                });
              }}
              options={[
                { id: "", label: "Any status" },
                ...SCRIPTED_WORKFLOW_RUN_STATUSES.map((status) => ({
                  id: status,
                  label: STATUS_FILTER_LABELS[status],
                })),
              ]}
              value={controller.runFilter.status ?? ""}
            />
          </div>
          {controller.runs.status === "ready" ? (
            controller.runs.value.items.length === 0 && controller.runsLeftOut === undefined ? (
              <OctantEmpty
                layout="line"
                detail="Nothing matches. Start a workflow from Definitions."
                title="No runs"
              />
            ) : (
              <WorkflowRunList
                hasMore={controller.runs.value.next !== undefined}
                loadingMore={controller.loadingMoreRuns}
                loadMoreFailure={controller.loadMoreRunsFailure}
                leftOut={controller.runsLeftOut}
                onLoadMore={controller.loadMoreRuns}
                onSelect={(runId) => {
                  if (props.narrow) pendingFocus.current = { runId };
                  controller.selectRun(runId);
                }}
                projectNames={props.projectNames}
                runs={controller.runs.value.items}
                rowRef={rememberFocus}
                threadsAwaitingPerson={props.threadsAwaitingPerson}
                {...(controller.selectedRunId === undefined
                  ? {}
                  : { selectedRunId: controller.selectedRunId })}
              />
            )
          ) : (
            <LoadNote load={controller.runs} what="the runs" />
          )}
        </div>
      )}
      {detailOpen ? (
        <div className="workflows__detail-pane">
          {props.narrow ? (
            <OctantButton
              className="workflows__back"
              data-return-to-run={controller.selectedRunId}
              onClick={() => {
                pendingFocus.current = { runId: controller.selectedRunId };
                controller.selectRun(undefined);
              }}
              ref={rememberFocus}
              type="button"
              variant="ghost"
            >
              <ArrowLeft aria-hidden="true" size={16} />
              Back to runs
            </OctantButton>
          ) : null}
          {found !== undefined ? (
            <WorkflowRunDetail
              answer={found}
              hasMoreSteps={found.steps.next !== undefined}
              loadingMoreSteps={controller.loadingMoreSteps}
              loadMoreStepsFailure={controller.loadMoreStepsFailure}
              stepsLeftOut={controller.stepsLeftOut}
              now={props.now}
              onAnswer={(question, choice, reason) =>
                props.send({
                  kind: "answer",
                  runId: found.run.runId,
                  requestId: question.requestId,
                  attempt: question.attempt,
                  choice,
                  ...workflowCommandConfirmationAnswer(question),
                  ...(reason === undefined ? {} : { reason }),
                })
              }
              onButton={props.onButton}
              onExpandStep={controller.expandStep}
              onLoadMoreSteps={controller.loadMoreSteps}
              onOpenLimits={props.onOpenLimits}
              onOpenThread={props.onOpenThread}
              onSignal={(wait, value) =>
                controller.signal({ runId: found.run.runId, waitId: wait.waitId, value })
              }
              steps={controller.steps}
              threadsAwaitingPerson={props.threadsAwaitingPerson}
            />
          ) : controller.run === undefined ? null : (
            <LoadNote load={controller.run} what="the run" />
          )}
        </div>
      ) : props.narrow ? null : (
        <p className="workflows__note">Choose a run to see where it stands.</p>
      )}
    </div>
  );
}

const STATUS_FILTER_LABELS: Readonly<Record<ScriptedWorkflowRouteRunStatus, string>> = {
  queued: RUN_STATUS_PRESENTATION.queued.label,
  running: RUN_STATUS_PRESENTATION.running.label,
  paused: RUN_STATUS_PRESENTATION.paused.label,
  cancelling: "Cancelling",
  ended: "Ended",
};
