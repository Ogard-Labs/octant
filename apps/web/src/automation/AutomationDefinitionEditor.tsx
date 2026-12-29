import { THREAD_ROUTES, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AutomationThreadDefinition,
  AutomationThreadDefinitionDraft,
  AutomationMissedRunPolicy,
  AutomationMode,
  AutomationThreadTargetPolicy,
} from "@octant/contracts";
import { environmentLabel } from "@octant/client-runtime/environment-selection";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { QuietRoutineSetting } from "./QuietRoutineSetting";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  automationAuthoritySummary,
  automationModeLabel,
  buildAutomationDraft,
  type AutomationEditorCatalog,
  type AutomationRunLevelChoice,
} from "@octant/domain/automation-center-model";
import {
  automationAuthorityProfileChoices,
  automationExecutionProfileChoices,
  automationProjectChoices,
  automationRunLevelChoices,
  automationStoredRunLevel,
} from "@octant/domain/automation-editor-form";
import { threadWaitPhrase } from "@octant/domain/routine-presentation";
import type { RoutineRequestDraft } from "@octant/domain/routine-request-draft";
import {
  initialRoutineScheduleState,
  routineTriggerToSave,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import {
  webhookConditionIssues,
  withoutUnfinishedWebhookConditions,
} from "@octant/domain/webhook-condition-form";
import type { LoadWebhookDeliveries } from "./AutomationWebhookDeliveries";
import { RoutineScheduleFields } from "./RoutineScheduleFields";
import { useWebhookFieldsSeen } from "./useWebhookFieldsSeen";

/**
 * Create/edit form for one Automation definition. Every choice is an exact
 * server-provided fact (host, mode, Project binding, profile receipts); the
 * form assembles the strict A1 draft, pre-validates it client-side, and the
 * server remains the final authority through the A2 command route.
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
}

const SERVER_FILE_TRIGGER_NOTE =
  "A file automation watches a folder on this computer, so a Project on a server offers no file trigger.";

export function AutomationDefinitionEditor(props: AutomationDefinitionEditorProps) {
  const { catalog, initial } = props;
  const ids = {
    name: useId(),
    task: useId(),
    host: useId(),
    project: useId(),
    execution: useId(),
    authority: useId(),
    confirm: useId(),
    runLevel: useId(),
    runLevelNote: useId(),
    eachRun: useId(),
    thread: useId(),
    fresh: useId(),
    merge: useId(),
    mergeNote: useId(),
  };

  const [displayName, setDisplayName] = useState(
    initial?.displayName ?? props.initialRequestDraft?.name ?? "",
  );
  const [taskPrompt, setTaskPrompt] = useState(
    initial?.taskPrompt ?? props.initialRequestDraft?.prompt ?? "",
  );
  const [firstHost] = catalog.hosts;
  const [hostId, setHostId] = useState(
    initial === undefined
      ? catalog.hosts.length === 1 && firstHost !== undefined
        ? String(firstHost.hostId)
        : ""
      : String(initial.hostId),
  );
  const [mode, setMode] = useState<AutomationMode>(initial?.mode ?? THREAD_ROUTE.folder);
  const [projectId, setProjectId] = useState(
    initial === undefined ? "" : String(initial.projectId),
  );
  const [executionProfileId, setExecutionProfileId] = useState(
    initial === undefined ? "" : String(initial.executionProfile.profileId),
  );
  const [authorityProfileId, setAuthorityProfileId] = useState(
    initial === undefined ? "" : String(initial.authorityProfile.profileId),
  );
  const [trigger, setTrigger] = useState<RoutineScheduleFormState>(() =>
    initialRoutineScheduleState(initial?.trigger ?? props.initialRequestDraft?.trigger),
  );
  const [missedRunPolicy, setMissedRunPolicy] = useState<AutomationMissedRunPolicy>(
    initial?.missedRunPolicy ?? "skip",
  );
  // Editing always requires an explicit fresh confirmation; never carry it over.
  const [runConfirmed, setRunConfirmed] = useState(false);
  const [quietWhenNothingToDo, setQuietWhenNothingToDo] = useState(
    initial?.quietWhenNothingToDo === true,
  );
  const [mergesItsPullRequests, setMergesItsPullRequests] = useState(
    initial?.agentMerge === "allowed",
  );
  const [targetPolicy, setTargetPolicy] = useState<AutomationThreadTargetPolicy>(
    initial?.targetPolicy ?? "new-thread",
  );
  const initialThreadId =
    initial?.targetPolicy === "same-thread" && initial.originThreadId !== undefined
      ? String(initial.originThreadId)
      : "";
  const [targetThreadId, setTargetThreadId] = useState(initialThreadId);
  // The routine's own thread belongs to its first mode and Project; picked
  // elsewhere it would hold a thread outside its Project.
  const currentThreadId =
    initial !== undefined && mode === initial.mode && projectId === String(initial.projectId)
      ? initialThreadId
      : "";
  const [freshSessionEachRun, setFreshSessionEachRun] = useState(
    initial?.sessionPolicy === "fresh-each-run",
  );
  // Absent until the person picks one, so a routine moved into a thread
  // follows that thread's level and one moved out asks first.
  const [runLevel, setRunLevel] = useState<AutomationRunLevelChoice | undefined>(
    initial === undefined ? undefined : automationStoredRunLevel(initial),
  );
  const [issues, setIssues] = useState<readonly string[]>([]);
  const [serverMessage, setServerMessage] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [saveAttempts, setSaveAttempts] = useState(0);
  const webhookFieldsSeen = useWebhookFieldsSeen({
    automation: initial,
    form: trigger,
    load: props.webhookDeliveries,
  });

  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const projectOptions = useMemo(
    () => automationProjectChoices(catalog, initial, mode),
    [catalog, initial, mode],
  );
  const executionOptions = useMemo(
    () => automationExecutionProfileChoices(catalog, initial, { hostId, mode, projectId }),
    [catalog, hostId, initial, mode, projectId],
  );
  const authorityOptions = useMemo(
    () => automationAuthorityProfileChoices(catalog, initial, mode),
    [catalog, initial, mode],
  );

  const selectedProject = projectOptions.find((project) => String(project.projectId) === projectId);
  const onServer = selectedProject?.serverLocation !== undefined;
  const selectedExecution = executionOptions.find(
    (option) => String(option.receipt.profileId) === executionProfileId,
  );
  const selectedAuthority = authorityOptions.find(
    (option) => String(option.receipt.profileId) === authorityProfileId,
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
    setExecutionProfileId("");
    setAuthorityProfileId("");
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
    if (inThread && targetThreadId === "") {
      setIssues(["Pick the thread each run continues in."]);
      return;
    }
    const result = buildAutomationDraft({
      displayName,
      taskPrompt,
      hostId,
      mode,
      project: selectedProject,
      executionProfile: selectedExecution?.receipt,
      authorityProfile: selectedAuthority?.receipt,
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
    if (result.kind === "invalid") {
      setIssues(result.issues);
      return;
    }
    setIssues([]);
    if (unfinished) return;
    setSubmitting(true);
    try {
      // Only a move names a thread: the host checks it then, and an edit that
      // keeps the routine's thread leaves that check where it was.
      const moved =
        inThread && (initial?.targetPolicy !== "same-thread" || targetThreadId !== currentThreadId);
      const failure = await props.onSubmit(result.draft, moved ? { targetThreadId } : undefined);
      if (failure !== undefined) setServerMessage(failure);
    } finally {
      setSubmitting(false);
    }
  }

  const editing = initial !== undefined;
  const hasProblems = issues.length > 0 || serverMessage !== undefined;

  return (
    <form
      aria-label={editing ? "Edit automation" : "New automation"}
      className="automation-editor"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h3 className="automation-editor__title">{editing ? "Edit automation" : "New automation"}</h3>

      {hasProblems ? (
        /* ui-boundary-exception: inline-field-error */
        <div className="automation-editor__problems" role="alert">
          {serverMessage === undefined ? null : <p>{serverMessage}</p>}
          {issues.length === 0 ? null : (
            <ul>
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <div className="automation-editor__field">
        <label htmlFor={ids.name}>Name</label>
        <OctantInput
          className="input"
          id={ids.name}
          onChange={(event) => setDisplayName(event.target.value)}
          ref={nameRef}
          type="text"
          value={displayName}
        />
      </div>

      <div className="automation-editor__field">
        <label htmlFor={ids.task}>Task for each run</label>
        <OctantTextarea
          className="textarea"
          id={ids.task}
          onChange={(event) => setTaskPrompt(event.target.value)}
          rows={3}
          value={taskPrompt}
        />
      </div>

      <div className="automation-editor__field">
        {/*
          The environment that will own and run this routine. It is chosen
          before anything else because everything below it — the Projects, the
          profiles, the bindings — is a fact of that host and not of this
          window. The names come from the shared environment vocabulary, so the
          machine you are sitting at reads "Local" here exactly as it does in
          the filter and on a row.
        */}
        <label htmlFor={ids.host}>Environment</label>
        <OctantSelectField
          className="select"
          id={ids.host}
          onValueChange={setHostId}
          options={[
            ...(catalog.hosts.length === 0 ? [{ id: "", label: "No environments available" }] : []),
            ...catalog.hosts.map((host) => ({
              id: String(host.hostId),
              label: environmentLabel({
                hostId: String(host.hostId),
                hostDisplayName: host.label,
                ...(props.localHostId === undefined ? {} : { localHostId: props.localHostId }),
              }),
            })),
          ]}
          value={hostId}
        />
      </div>

      <div className="automation-editor__field automation-editor__mode">
        <span>Runs in</span>
        <OctantToggleGroup<AutomationMode>
          aria-label="Runs in"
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
      </div>

      <div className="automation-editor__field">
        <label htmlFor={ids.project}>Project</label>
        <OctantSelectField
          className="select"
          id={ids.project}
          onValueChange={(value) => {
            setProjectId(value);
            setExecutionProfileId("");
            setTargetThreadId("");
            const next = projectOptions.find((project) => String(project.projectId) === value);
            if (next?.serverLocation !== undefined && trigger.kind === "file-arrival")
              setTrigger((previous) => ({ ...previous, kind: "once" }));
          }}
          options={[
            { id: "", label: "Choose a Project" },
            ...projectOptions.map((project) => ({
              id: String(project.projectId),
              label:
                project.serverLocation === undefined
                  ? project.name
                  : `${project.name} — ${project.serverLocation}`,
            })),
          ]}
          value={projectId}
        />
        {projectOptions.length === 0 ? (
          <p className="automation-editor__note" role="status">
            No matching Projects are available on this computer.
          </p>
        ) : null}
      </div>

      <div className="automation-editor__field">
        <label htmlFor={ids.execution}>Execution profile</label>
        <OctantSelectField
          className="select"
          id={ids.execution}
          onValueChange={setExecutionProfileId}
          options={[
            { id: "", label: "Choose an execution profile" },
            ...executionOptions.map((option) => ({
              id: String(option.receipt.profileId),
              label: option.label,
            })),
          ]}
          value={executionProfileId}
        />
        {executionOptions.length === 0 ? (
          <p className="automation-editor__note" role="status">
            No profiles fit this choice.
          </p>
        ) : null}
      </div>

      <div className="automation-editor__field">
        <label htmlFor={ids.authority}>Authority profile</label>
        <OctantSelectField
          className="select"
          id={ids.authority}
          onValueChange={setAuthorityProfileId}
          options={[
            { id: "", label: "Choose an authority profile" },
            ...authorityOptions.map((option) => ({
              id: String(option.receipt.profileId),
              label: option.label,
            })),
          ]}
          value={authorityProfileId}
        />
        {selectedAuthority === undefined ? null : (
          <p className="automation-editor__note">
            {automationAuthoritySummary(selectedAuthority.receipt)}
          </p>
        )}
        {authorityOptions.length === 0 ? (
          <p className="automation-editor__note" role="status">
            No access profiles fit this choice.
          </p>
        ) : null}
      </div>

      {initial?.trigger.kind === "thread-finished" ? (
        <p className="automation-editor__note">
          Runs once when the watched thread {threadWaitPhrase(initial.trigger.condition)}. What it
          waits for can&apos;t be changed. To wait for something else, set up a new wait.
        </p>
      ) : (
        <RoutineScheduleFields
          fileMode={mode === THREAD_ROUTE.checkout ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder}
          allowIntegrationEvents={mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout}
          eventSources={catalog.eventSources ?? []}
          allowFileArrivals={
            (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout) && !onServer
          }
          missedRunPolicy={missedRunPolicy}
          onMissedRunPolicyChange={setMissedRunPolicy}
          onTriggerChange={setTrigger}
          saveAttempts={saveAttempts}
          trigger={trigger}
          webhookFieldsSeen={webhookFieldsSeen}
        />
      )}
      {onServer ? <p className="automation-editor__note">{SERVER_FILE_TRIGGER_NOTE}</p> : null}

      <div className="automation-editor__field">
        <label htmlFor={ids.eachRun}>Each run</label>
        <OctantSelectField
          className="select"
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
            className="select"
            id={ids.thread}
            onValueChange={setTargetThreadId}
            options={[
              { id: "", label: "Choose a thread" },
              ...(currentThreadId !== "" &&
              !threadOptions.some((thread) => thread.threadId === currentThreadId)
                ? [{ id: currentThreadId, label: "Current thread" }]
                : []),
              ...threadOptions.map((thread) => ({ id: thread.threadId, label: thread.title })),
            ]}
            value={targetThreadId}
          />
          {threadOptions.length === 0 && currentThreadId === "" ? (
            <p className="automation-editor__note" role="status">
              This Project has no open threads.
            </p>
          ) : null}
        </div>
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
            Each run starts on a clean session in its thread; the next message there continues from
            the latest run.
          </p>
        </>
      ) : null}

      {mode === THREAD_ROUTE.text ? (
        <p className="automation-editor__note">
          This automation runs without access to files, commands or Git. There is no access level to
          choose.
        </p>
      ) : (
        <div className="automation-editor__field">
          <label htmlFor={ids.runLevel}>Access for each run</label>
          <OctantSelectField
            className="select"
            id={ids.runLevel}
            onValueChange={(value) => setRunLevel(value as AutomationRunLevelChoice)}
            options={runLevelOptions}
            value={runLevelShown}
          />
          <p className="automation-editor__note" id={ids.runLevelNote}>
            {inThread
              ? "Follow the thread runs each turn with its thread's access when it runs, Full access included if the thread is raised to it. Any other access picked here is what each run uses, above or below its thread's. "
              : "A run uses the access picked here, even above the Project's. "}
            Full access means no sandbox and no prompts, so a run may change files and run commands
            with nobody asked. Ask first, every run asks.
          </p>
        </div>
      )}

      {mode !== THREAD_ROUTE.text ? (
        <QuietRoutineSetting checked={quietWhenNothingToDo} onChange={setQuietWhenNothingToDo} />
      ) : null}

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
            A run may merge the pull request its own thread opened, with nobody asked, once GitHub
            shows its required checks passing on the head the run saw. Off, a merge always asks.
          </p>
        </>
      ) : null}

      <div className="automation-editor__field automation-editor__confirmation">
        <OctantCheckbox
          checked={runConfirmed}
          id={ids.confirm}
          onChange={(event) => setRunConfirmed(event.target.checked)}
        />
        <label htmlFor={ids.confirm}>I confirm these settings for every run</label>
      </div>

      <div className="automation-editor__actions">
        <OctantButton disabled={submitting} type="submit" variant="default">
          {submitting ? "Saving…" : editing ? "Save changes" : "Save automation"}
        </OctantButton>
        <OctantButton onClick={props.onCancel} type="button" variant="secondary">
          Cancel
        </OctantButton>
      </div>
    </form>
  );
}
