import "../styles/page-list.css";
import { THREAD_ROUTES, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AutomationThreadDefinition,
  AutomationThreadDefinitionDraft,
  AutomationMissedRunPolicy,
  AutomationMode,
  AutomationThreadTargetPolicy,
} from "@octant/contracts";
import { environmentLabel } from "@octant/client-runtime/environment-selection";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { QuietRoutineSetting } from "./QuietRoutineSetting";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  automationModeLabel,
  automationTriggerFieldIssues,
  buildAutomationDraft,
  MAX_AUTOMATION_NAME_LENGTH,
  MAX_AUTOMATION_PROMPT_LENGTH,
  type AutomationDraftField,
  type AutomationDraftFieldIssue,
  type AutomationEditorCatalog,
  type AutomationRunLevelChoice,
} from "@octant/domain/automation-center-model";
import {
  automationModelChoices,
  automationModelKey,
  automationProfilesForModel,
  automationProjectChoices,
  automationRunLevelChoices,
  automationStoredRunLevel,
} from "@octant/domain/automation-editor-form";
import { threadWaitPhrase } from "@octant/domain/routine-presentation";
import type { RoutineRequestDraft } from "@octant/domain/routine-request-draft";
import {
  initialRoutineScheduleState,
  routineScheduleFormValue,
  routineTriggerToSave,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import {
  webhookConditionIssues,
  withoutUnfinishedWebhookConditions,
} from "@octant/domain/webhook-condition-form";
import {
  automationDraftKey,
  dropAutomationDraft,
  keepAutomationDraft,
  keptAutomationDraft,
  type AutomationEditorDraft,
} from "./automationEditorDraft";
import type { LoadWebhookDeliveries } from "./AutomationWebhookDeliveries";
import { RoutineScheduleFields } from "./RoutineScheduleFields";
import { useWebhookFieldsSeen } from "./useWebhookFieldsSeen";
import { viewerTimeZone } from "./viewerTimeZone";

/**
 * Create/edit form for one Automation definition. A person chooses what a new
 * thread asks for: a Project, a model and an access level. The profile the
 * definition is saved under is picked behind them from what the server
 * offers; the form checks the draft and the server decides.
 */
export interface AutomationDefinitionEditorProps {
  readonly catalog: AutomationEditorCatalog;
  /** Which host this window runs on, so its row reads "Local" like everywhere else. */
  readonly localHostId?: string;
  /** Present when editing an existing definition. */
  readonly initial?: AutomationThreadDefinition;
  /** Parsed values carried forward from the routine composer. */
  readonly initialRequestDraft?: RoutineRequestDraft;
  /** Reads a stored webhook routine's deliveries, whose fields its conditions then suggest. */
  readonly webhookDeliveries?: LoadWebhookDeliveries;
  readonly onCancel: () => void;
  /**
   * Returns a bounded failure message to display, or undefined on success.
   * `placement` names the thread a routine is moved into, which the host
   * checks before it runs there; absent, a routine keeps the thread it has.
   */
  readonly onSubmit: (
    draft: AutomationThreadDefinitionDraft,
    placement?: { readonly targetThreadId: string },
  ) => Promise<string | undefined>;
  /** Injectable strict-UTC clock for deterministic confirmation instants. */
  readonly now?: () => string;
  /** Injectable UUID source for run confirmation revisions. */
  readonly generateId?: () => string;
  /** The zone a new schedule starts in; the computer's own when absent. */
  readonly timeZone?: string;
}

/** What a field says when it is empty, in the form's own words. */
const FIELD_MESSAGES: Partial<Record<AutomationDraftField, string>> = {
  project: "Choose a Project.",
  model: "Choose a model.",
  confirmation: "Confirm the settings before you save.",
};

const SERVER_FILE_TRIGGER_NOTE =
  "A file automation watches a folder on this computer, so a Project on a server offers no file trigger.";

/** What each kind of thread means for a run, said where the kind is chosen. */
const MODE_MEANING: Readonly<Record<AutomationMode, string>> = {
  [THREAD_ROUTE.text]: "A run only writes an answer. It has no files, commands or Git.",
  [THREAD_ROUTE.folder]: "A run works with the files in the Project's folder.",
  [THREAD_ROUTE.checkout]: "A run works on the Project's code, in a separate worktree.",
};

export function AutomationDefinitionEditor(props: AutomationDefinitionEditorProps) {
  const { catalog, initial } = props;
  const ids = {
    name: useId(),
    nameError: useId(),
    task: useId(),
    taskError: useId(),
    host: useId(),
    runsIn: useId(),
    project: useId(),
    projectNote: useId(),
    projectError: useId(),
    model: useId(),
    modelError: useId(),
    confirm: useId(),
    confirmError: useId(),
    runLevel: useId(),
    runLevelNote: useId(),
    eachRun: useId(),
    thread: useId(),
    threadError: useId(),
    fresh: useId(),
    merge: useId(),
    mergeNote: useId(),
  };
  const draftKey = automationDraftKey(initial);
  // A described automation starts its own form; anything else opens as it was
  // left, so text typed before leaving the page is still there.
  const [kept] = useState(() =>
    props.initialRequestDraft === undefined ? keptAutomationDraft(draftKey) : undefined,
  );

  const [displayName, setDisplayName] = useState(
    kept?.displayName ?? initial?.displayName ?? props.initialRequestDraft?.name ?? "",
  );
  const [taskPrompt, setTaskPrompt] = useState(
    kept?.taskPrompt ?? initial?.taskPrompt ?? props.initialRequestDraft?.prompt ?? "",
  );
  const [firstHost] = catalog.hosts;
  const [hostId, setHostId] = useState(
    kept?.hostId ??
      (initial === undefined
        ? catalog.hosts.length === 1 && firstHost !== undefined
          ? String(firstHost.hostId)
          : ""
        : String(initial.hostId)),
  );
  const [mode, setMode] = useState<AutomationMode>(
    kept?.mode ?? initial?.mode ?? THREAD_ROUTE.folder,
  );
  const [projectId, setProjectId] = useState(
    kept?.projectId ?? (initial === undefined ? "" : String(initial.projectId)),
  );
  // Absent until the person picks one: the form shows the model a new thread
  // would start on, or the one the automation already has.
  const [pickedModel, setPickedModel] = useState<AutomationEditorDraft["model"]>(kept?.model);
  const [trigger, setTrigger] = useState<RoutineScheduleFormState>(
    () =>
      kept?.trigger ??
      initialRoutineScheduleState(initial?.trigger ?? props.initialRequestDraft?.trigger, {
        timeZone: props.timeZone ?? viewerTimeZone(),
      }),
  );
  const [missedRunPolicy, setMissedRunPolicy] = useState<AutomationMissedRunPolicy>(
    kept?.missedRunPolicy ?? initial?.missedRunPolicy ?? "skip",
  );
  // Editing always requires an explicit fresh confirmation; never carry it over.
  const [runConfirmed, setRunConfirmed] = useState(false);
  const [quietWhenNothingToDo, setQuietWhenNothingToDo] = useState(
    kept?.quietWhenNothingToDo ?? initial?.quietWhenNothingToDo === true,
  );
  const [mergesItsPullRequests, setMergesItsPullRequests] = useState(
    kept?.mergesItsPullRequests ?? initial?.agentMerge === "allowed",
  );
  const [targetPolicy, setTargetPolicy] = useState<AutomationThreadTargetPolicy>(
    kept?.targetPolicy ?? initial?.targetPolicy ?? "new-thread",
  );
  const initialThreadId =
    initial?.targetPolicy === "same-thread" && initial.originThreadId !== undefined
      ? String(initial.originThreadId)
      : "";
  const [targetThreadId, setTargetThreadId] = useState(kept?.targetThreadId ?? initialThreadId);
  // The routine's own thread belongs to its first mode and Project; picked
  // elsewhere it would hold a thread outside its Project.
  const currentThreadId =
    initial !== undefined && mode === initial.mode && projectId === String(initial.projectId)
      ? initialThreadId
      : "";
  const [freshSessionEachRun, setFreshSessionEachRun] = useState(
    kept?.freshSessionEachRun ?? initial?.sessionPolicy === "fresh-each-run",
  );
  // Absent until the person picks one, so a routine moved into a thread
  // follows that thread's level and one moved out asks first.
  const [runLevel, setRunLevel] = useState<AutomationRunLevelChoice | undefined>(
    kept?.runLevel ?? (initial === undefined ? undefined : automationStoredRunLevel(initial)),
  );
  const [issues, setIssues] = useState<ReadonlyArray<AutomationDraftFieldIssue>>([]);
  const [threadMissing, setThreadMissing] = useState(false);
  const [serverMessage, setServerMessage] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [saveAttempts, setSaveAttempts] = useState(0);

  const entered: AutomationEditorDraft = {
    displayName,
    taskPrompt,
    hostId,
    mode,
    projectId,
    model: pickedModel,
    trigger,
    missedRunPolicy,
    targetPolicy,
    targetThreadId,
    freshSessionEachRun,
    runLevel,
    quietWhenNothingToDo,
    mergesItsPullRequests,
  };
  const enteredRef = useRef(entered);
  const openedWith = useRef(entered);
  const finished = useRef(false);
  enteredRef.current = entered;
  // Kept as the form goes, whatever took it away: another page, another
  // automation, a closed window tab. Cancel and a save finish with it.
  useEffect(
    () => () => {
      const now = enteredRef.current;
      const first = openedWith.current;
      const changed = (Object.keys(now) as ReadonlyArray<keyof AutomationEditorDraft>).some(
        (key) => now[key] !== first[key],
      );
      if (!finished.current && (changed || kept !== undefined || props.initialRequestDraft))
        keepAutomationDraft(draftKey, now);
    },
    [draftKey, kept, props.initialRequestDraft],
  );

  const webhookFieldsSeen = useWebhookFieldsSeen({
    automation: initial,
    form: trigger,
    load: props.webhookDeliveries,
  });

  const formRef = useRef<HTMLFormElement>(null);
  const [seekProblem, setSeekProblem] = useState(0);
  // A save that stopped takes the person to the first field that is wrong.
  useEffect(() => {
    if (seekProblem === 0) return;
    const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    field?.focus();
  }, [seekProblem]);

  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const projectOptions = useMemo(
    () => automationProjectChoices(catalog, initial, mode),
    [catalog, initial, mode],
  );
  const selectedProject = projectOptions.find((project) => String(project.projectId) === projectId);
  const onServer = selectedProject?.serverLocation !== undefined;
  const models = useMemo(
    () =>
      automationModelChoices(catalog, initial, {
        hostId,
        mode,
        projectId,
        onServer,
        picked: pickedModel,
      }),
    [catalog, hostId, initial, mode, onServer, pickedModel, projectId],
  );
  const profiles =
    models.shown === undefined
      ? undefined
      : automationProfilesForModel(catalog, initial, {
          hostId,
          mode,
          projectId,
          model: models.shown,
        });
  // Projects of this kind that an automation cannot use yet, for want of a
  // worktree one of their threads prepared.
  const unprepared =
    mode !== THREAD_ROUTE.checkout
      ? []
      : (catalog.workflowProjects ?? []).filter(
          (project) =>
            project.mode === mode &&
            !projectOptions.some((option) => String(option.projectId) === project.projectId),
        );

  function changeMode(nextMode: AutomationMode) {
    if (nextMode === mode) return;
    setMode(nextMode);
    if (
      nextMode === THREAD_ROUTE.text &&
      (trigger.kind === "file-arrival" || trigger.kind === "integration-event")
    )
      setTrigger((previous) => ({ ...previous, kind: "once" }));
    setProjectId("");
    setPickedModel(undefined);
    setTargetThreadId("");
    if (nextMode === THREAD_ROUTE.text)
      setTargetPolicy(initial?.mode === THREAD_ROUTE.text ? initial.targetPolicy : "new-thread");
  }

  const inThread = targetPolicy === "same-thread";
  const threadOptions = (catalog.threads ?? []).filter(
    (thread) => thread.mode === mode && thread.projectId === projectId,
  );
  const { options: runLevelOptions, shown: runLevelShown } = automationRunLevelChoices(
    targetPolicy,
    runLevel,
  );

  async function submit() {
    setServerMessage(undefined);
    // The condition itself says what it lacks, so the list above does not.
    const unfinished = webhookConditionIssues(trigger).length > 0;
    if (unfinished) setSaveAttempts((count) => count + 1);
    const noThread = inThread && targetThreadId === "";
    setThreadMissing(noThread);
    const result = buildAutomationDraft({
      displayName,
      taskPrompt,
      hostId,
      mode,
      project: selectedProject,
      executionProfile: profiles?.executionProfile,
      authorityProfile: profiles?.authorityProfile,
      trigger: routineTriggerToSave(initial?.trigger, withoutUnfinishedWebhookConditions(trigger)),
      missedRunPolicy,
      runConfirmed,
      runLevel: runLevelShown,
      targetPolicy,
      freshSessionEachRun,
      quietWhenNothingToDo,
      mergesItsPullRequests,
      ...(initial?.playbookName === undefined ? {} : { playbookName: initial.playbookName }),
      ...(initial === undefined
        ? {}
        : { previousConfirmationRevision: initial.deliveryTarget.revision }),
      actorId: catalog.actorId,
      now: (props.now ?? (() => new Date().toISOString()))(),
      generateId: props.generateId ?? (() => crypto.randomUUID()),
    });
    if (result.kind === "invalid" || noThread || unfinished) {
      setIssues(result.kind === "invalid" ? result.fields : []);
      setSeekProblem((count) => count + 1);
      return;
    }
    setIssues([]);
    setSubmitting(true);
    try {
      // Only a move names a thread: the host checks it then, and an edit that
      // keeps the routine's thread leaves that check where it was.
      const moved =
        inThread && (initial?.targetPolicy !== "same-thread" || targetThreadId !== currentThreadId);
      const failure = await props.onSubmit(result.draft, moved ? { targetThreadId } : undefined);
      if (failure !== undefined) setServerMessage(failure);
      else {
        finished.current = true;
        dropAutomationDraft(draftKey);
      }
    } finally {
      setSubmitting(false);
    }
  }

  const cancel = () => {
    finished.current = true;
    dropAutomationDraft(draftKey);
    props.onCancel();
  };
  const editing = initial !== undefined;
  // A message goes away once its field is right, not at the next save.
  const messageOf = (field: AutomationDraftField, wrong: boolean): string | undefined => {
    const found = wrong ? issues.find((issue) => issue.field === field) : undefined;
    return found === undefined ? undefined : (FIELD_MESSAGES[field] ?? found.message);
  };
  const problems = {
    name: messageOf(
      "name",
      displayName.trim() === "" || displayName.trim().length > MAX_AUTOMATION_NAME_LENGTH,
    ),
    task: messageOf(
      "task",
      taskPrompt.trim() === "" || taskPrompt.trim().length > MAX_AUTOMATION_PROMPT_LENGTH,
    ),
    project: messageOf("project", selectedProject === undefined),
    // Which models there are waits for the Project, so its own message does too.
    model: messageOf("model", selectedProject !== undefined && profiles === undefined),
    confirmation: messageOf("confirmation", !runConfirmed),
  };
  const scheduleIssues =
    issues.some((issue) => issue.field === "schedule") &&
    initial?.trigger.kind !== "thread-finished"
      ? automationTriggerFieldIssues(
          routineScheduleFormValue(withoutUnfinishedWebhookConditions(trigger)),
        )
      : [];
  const noThreadChosen = threadMissing && inThread && targetThreadId === "";
  const unplaced = issues.find((issue) => issue.field === undefined)?.message;
  const stopped =
    noThreadChosen ||
    scheduleIssues.length > 0 ||
    [problems.name, problems.task, problems.project, problems.model].some(
      (message) => message !== undefined,
    );
  const footerProblem =
    serverMessage ?? unplaced ?? (stopped ? "Fill in the marked fields to save." : undefined);

  return (
    <form
      aria-label={editing ? "Edit automation" : "New automation"}
      className="automation-editor"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      ref={formRef}
    >
      <h2 className="oct-subject-title automation-editor__title">
        {editing ? "Edit automation" : "New automation"}
      </h2>

      <div className="automation-editor__fields oct-under-bar">
        <div className="automation-editor__field">
          <label htmlFor={ids.name}>Name</label>
          <OctantInput
            {...invalid(problems.name, ids.nameError)}
            id={ids.name}
            onChange={(event) => setDisplayName(event.target.value)}
            ref={nameRef}
            type="text"
            value={displayName}
          />
          <Problem id={ids.nameError} message={problems.name} />
        </div>

        <div className="automation-editor__field">
          <label htmlFor={ids.task}>Task for each run</label>
          <OctantTextarea
            {...invalid(problems.task, ids.taskError)}
            id={ids.task}
            onChange={(event) => setTaskPrompt(event.target.value)}
            rows={3}
            value={taskPrompt}
          />
          <Problem id={ids.taskError} message={problems.task} />
        </div>

        <EditorPart label="Where it runs">
          <div className="automation-editor__field">
            <span id={ids.runsIn}>Runs in</span>
            <OctantToggleGroup<AutomationMode>
              aria-labelledby={ids.runsIn}
              onValueChange={(value) => {
                const next = value[0];
                if (next !== undefined) changeMode(next);
              }}
              value={[mode]}
            >
              {THREAD_ROUTES.map((option) => (
                <OctantToggleGroupItem
                  className="automation-editor__mode-option"
                  key={option}
                  value={option}
                >
                  {automationModeLabel(option)}
                </OctantToggleGroupItem>
              ))}
            </OctantToggleGroup>
            <p className="automation-editor__note">{MODE_MEANING[mode]}</p>
          </div>

          <div className="automation-editor__pair">
            <div className="automation-editor__field">
              <label htmlFor={ids.project}>Project</label>
              <OctantSelectField
                {...invalid(
                  problems.project,
                  ids.projectError,
                  projectOptions.length === 0 || unprepared.length > 0
                    ? ids.projectNote
                    : undefined,
                )}
                id={ids.project}
                onValueChange={(value) => {
                  setProjectId(value);
                  setTargetThreadId("");
                  const next = projectOptions.find(
                    (project) => String(project.projectId) === value,
                  );
                  if (next?.serverLocation !== undefined && trigger.kind === "file-arrival")
                    setTrigger((previous) => ({ ...previous, kind: "once" }));
                }}
                options={projectOptions.map((project) => ({
                  id: String(project.projectId),
                  label:
                    project.serverLocation === undefined
                      ? project.name
                      : `${project.name} — ${project.serverLocation}`,
                }))}
                placeholder="Choose a Project"
                value={projectId}
              />
              <Problem id={ids.projectError} message={problems.project} />
            </div>
            <div className="automation-editor__field">
              {/* The computer that owns and runs it, named as the filter and the
                rows name it: the one you sit at reads "Local". */}
              <label htmlFor={ids.host}>Environment</label>
              <OctantSelectField
                id={ids.host}
                onValueChange={setHostId}
                options={[
                  ...(catalog.hosts.length === 0
                    ? [{ id: "", label: "No environments available" }]
                    : []),
                  ...catalog.hosts.map((host) => ({
                    id: String(host.hostId),
                    label: environmentLabel({
                      hostId: String(host.hostId),
                      hostDisplayName: host.label,
                      ...(props.localHostId === undefined
                        ? {}
                        : { localHostId: props.localHostId }),
                    }),
                  })),
                ]}
                value={hostId}
              />
            </div>
          </div>
          {unprepared.length > 0 ? (
            <p className="automation-editor__note" id={ids.projectNote}>
              {`${
                unprepared.length === 1
                  ? `${unprepared[0]?.name ?? "This Project"} is not listed yet. Start a thread in it first, in a worktree of its own.`
                  : `${unprepared.map((project) => project.name).join(", ")} are not listed yet. Start a thread in each first, in a worktree of its own.`
              } An automation then runs there.`}
            </p>
          ) : projectOptions.length === 0 ? (
            <p className="automation-editor__note" id={ids.projectNote}>
              {`No Project on this computer has ${automationModeLabel(mode).toLowerCase()}. Add one, or choose another kind of thread.`}
            </p>
          ) : null}

          <div className="automation-editor__field">
            <label htmlFor={ids.model}>Model</label>
            <OctantSelectField
              {...invalid(problems.model, ids.modelError)}
              disabled={models.options.length === 0}
              id={ids.model}
              onValueChange={(value) => {
                const next = models.options.find((model) => automationModelKey(model) === value);
                if (next !== undefined)
                  setPickedModel({
                    providerInstanceId: next.providerInstanceId,
                    modelId: next.modelId,
                  });
              }}
              options={models.options.map((model) => ({
                id: automationModelKey(model),
                label: model.label,
              }))}
              placeholder="No model available"
              value={models.shown === undefined ? "" : automationModelKey(models.shown)}
            />
            <Problem id={ids.modelError} message={problems.model} />
          </div>
          {models.options.length === 0 ? (
            <p className="automation-editor__note" role="status">
              No model is ready for this. Turn on a provider in Settings.
            </p>
          ) : null}
          {mode === THREAD_ROUTE.text ? null : (
            <>
              <div className="automation-editor__pair">
                <div className="automation-editor__field">
                  <label htmlFor={ids.runLevel}>Access</label>
                  <OctantSelectField
                    aria-describedby={ids.runLevelNote}
                    id={ids.runLevel}
                    onValueChange={(value) => setRunLevel(value as AutomationRunLevelChoice)}
                    options={runLevelOptions}
                    value={runLevelShown}
                  />
                </div>
              </div>
              <p className="automation-editor__note" id={ids.runLevelNote}>
                {runLevelShown === "full-access"
                  ? "No sandbox and no questions: a run can change any file and run any command with nobody asked."
                  : runLevelShown === "thread"
                    ? "Each run uses the access its thread has at the time, Full access too."
                    : runLevelShown === "project"
                      ? "Each run uses the access new threads in the Project start with."
                      : inThread
                        ? "Every run has this access, also when its thread has another."
                        : "Every run has this access, also when the Project starts its threads with less."}
              </p>
            </>
          )}

          <div className="automation-editor__pair">
            <div className="automation-editor__field">
              <label htmlFor={ids.eachRun}>Each run</label>
              <OctantSelectField
                id={ids.eachRun}
                onValueChange={(value) => setTargetPolicy(value as AutomationThreadTargetPolicy)}
                options={[
                  { id: "new-thread", label: "Starts a new thread" },
                  { id: "same-thread", label: "Continues in a thread" },
                ]}
                value={targetPolicy}
              />
            </div>
            {inThread ? (
              <div className="automation-editor__field">
                <label htmlFor={ids.thread}>Thread</label>
                <OctantSelectField
                  {...invalid(
                    noThreadChosen ? "Choose the thread each run continues in." : undefined,
                    ids.threadError,
                  )}
                  id={ids.thread}
                  onValueChange={setTargetThreadId}
                  options={[
                    ...(currentThreadId !== "" &&
                    !threadOptions.some((thread) => thread.threadId === currentThreadId)
                      ? [{ id: currentThreadId, label: "Current thread" }]
                      : []),
                    ...threadOptions.map((thread) => ({
                      id: thread.threadId,
                      label: thread.title,
                    })),
                  ]}
                  placeholder="Choose a thread"
                  value={targetThreadId}
                />
                <Problem
                  id={ids.threadError}
                  message={noThreadChosen ? "Choose the thread each run continues in." : undefined}
                />
              </div>
            ) : null}
          </div>
          {inThread && projectId !== "" && threadOptions.length === 0 && currentThreadId === "" ? (
            <p className="automation-editor__note" role="status">
              This Project has no open threads.
            </p>
          ) : null}
          {inThread && trigger.kind !== "once" ? (
            <>
              <div className="automation-editor__field automation-editor__confirmation">
                <OctantCheckbox
                  checked={freshSessionEachRun}
                  id={ids.fresh}
                  onChange={(event) => setFreshSessionEachRun(event.target.checked)}
                />
                <label htmlFor={ids.fresh}>Start a fresh session each run</label>
              </div>
              <p className="automation-editor__note">
                Each run starts on a clean session in its thread; the next message there continues
                from the latest run.
              </p>
            </>
          ) : null}
        </EditorPart>

        <EditorPart label="When it runs">
          {initial?.trigger.kind === "thread-finished" ? (
            <p className="automation-editor__note">
              Runs once when the watched thread {threadWaitPhrase(initial.trigger.condition)}. What
              it waits for can&apos;t be changed. To wait for something else, set up a new wait.
            </p>
          ) : (
            <RoutineScheduleFields
              fileMode={
                mode === THREAD_ROUTE.checkout ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder
              }
              allowIntegrationEvents={
                mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout
              }
              eventSources={catalog.eventSources ?? []}
              allowFileArrivals={
                (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout) && !onServer
              }
              issues={scheduleIssues}
              missedRunPolicy={missedRunPolicy}
              onMissedRunPolicyChange={setMissedRunPolicy}
              onTriggerChange={setTrigger}
              saveAttempts={saveAttempts}
              trigger={trigger}
              webhookFieldsSeen={webhookFieldsSeen}
            />
          )}
          {onServer ? <p className="automation-editor__note">{SERVER_FILE_TRIGGER_NOTE}</p> : null}
        </EditorPart>

        {mode === THREAD_ROUTE.text ? null : (
          <EditorPart label="Afterwards">
            <QuietRoutineSetting
              checked={quietWhenNothingToDo}
              onChange={setQuietWhenNothingToDo}
            />
            {mode === THREAD_ROUTE.checkout ? (
              <>
                <div className="automation-editor__field automation-editor__confirmation">
                  <OctantCheckbox
                    aria-describedby={ids.mergeNote}
                    checked={mergesItsPullRequests}
                    id={ids.merge}
                    onChange={(event) => setMergesItsPullRequests(event.target.checked)}
                  />
                  <label htmlFor={ids.merge}>Merge the pull requests it opens</label>
                </div>
                <p className="automation-editor__note" id={ids.mergeNote}>
                  A run may merge the pull request its own thread opened, with nobody asked, once
                  GitHub shows its required checks passing on the head the run saw. Off, a merge
                  always asks.
                </p>
              </>
            ) : null}
          </EditorPart>
        )}
      </div>

      {/* The answers and what they wait for stay in view while the fields
          scroll: Save stood below the window's edge. */}
      <div className="automation-editor__footer">
        <div className="automation-editor__field automation-editor__confirmation">
          <OctantCheckbox
            {...invalid(problems.confirmation, ids.confirmError)}
            checked={runConfirmed}
            id={ids.confirm}
            onChange={(event) => setRunConfirmed(event.target.checked)}
          />
          <label htmlFor={ids.confirm}>I confirm these settings for every run</label>
        </div>
        <Problem id={ids.confirmError} message={problems.confirmation} />
        <div className="automation-editor__actions">
          {footerProblem === undefined ? null : (
            <OctantFieldError className="automation-editor__stopped">
              {footerProblem}
            </OctantFieldError>
          )}
          <OctantButton onClick={cancel} type="button" variant="secondary">
            Cancel
          </OctantButton>
          <OctantButton disabled={submitting} type="submit" variant="default">
            {submitting ? "Saving…" : editing ? "Save changes" : "Save automation"}
          </OctantButton>
        </div>
      </div>
    </form>
  );
}

/** One group of the form under its own quiet name, so the fields do not read as one long column. */
function EditorPart(props: { readonly label: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="automation-editor__part">
      <h3 className="page-section__head" id={id}>
        <span className="page-section__name">{props.label}</span>
      </h3>
      {props.children}
    </section>
  );
}

function Problem(props: { readonly id: string; readonly message: string | undefined }) {
  return props.message === undefined ? null : (
    <OctantFieldError id={props.id}>{props.message}</OctantFieldError>
  );
}

/** Marks a control wrong and names the message that says why, beside the note it always has. */
function invalid(message: string | undefined, errorId: string, noteId?: string) {
  const described = [message === undefined ? undefined : errorId, noteId]
    .filter((id) => id !== undefined)
    .join(" ");
  return {
    ...(message === undefined ? {} : { "aria-invalid": true as const }),
    ...(described === "" ? {} : { "aria-describedby": described }),
  };
}
