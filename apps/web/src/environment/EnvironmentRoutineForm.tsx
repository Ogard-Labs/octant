import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import "../styles/environment.css";
import {
  decodeAutomationThreadRoutineRequest,
  type AutomationMissedRunPolicy,
  type AutomationThreadTargetPolicy,
  type AutomationThreadRoutineRequest,
} from "@octant/contracts/automation";
import { useId, useState } from "react";
import {
  automationTriggerIssues,
  MAX_AUTOMATION_NAME_LENGTH,
  MAX_AUTOMATION_PROMPT_LENGTH,
} from "@octant/domain/automation-center-model";
import {
  initialRoutineScheduleState,
  routineScheduleFormValue,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import { RoutineScheduleFields } from "../automation/RoutineScheduleFields";
import { OctantButton } from "../ui/base/OctantButton";
import { QuietRoutineSetting } from "../automation/QuietRoutineSetting";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";

function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "";
  }
}

/**
 * A new routine set up from the thread: what the Automation Center's editor
 * asks for a schedule, with the parts that carry authority left out. The host
 * takes this thread's Project, mode, binding, and an approval-gated profile
 * from the thread itself, so the form cannot name anything wider. A Chat
 * thread's routine runs in that thread: one that starts a new text thread per
 * run is made in Automations.
 */
export function EnvironmentRoutineForm(props: {
  readonly threadId: string;
  readonly projectId: string;
  readonly mode: ThreadRoute;
  readonly busy: boolean;
  readonly onSubmit: (request: AutomationThreadRoutineRequest) => void;
  readonly onClose: () => void;
  /** True on a coordinator thread, whose automations may start a playbook. */
  readonly coordinator?: boolean;
}) {
  const ids = {
    name: useId(),
    prompt: useId(),
    target: useId(),
    fresh: useId(),
    playbook: useId(),
  };
  const [targetPolicy, setTargetPolicy] = useState<AutomationThreadTargetPolicy>(
    props.mode === THREAD_ROUTE.text ? "same-thread" : "new-thread",
  );
  const [quietWhenNothingToDo, setQuietWhenNothingToDo] = useState(false);
  const [freshEachRun, setFreshEachRun] = useState(false);
  // A clean session per run is a choice for a routine that runs in this thread.
  const offersFreshSession = targetPolicy === "same-thread";
  // A coordinator's playbook runs in its own thread; the host refuses the name
  // unless this thread coordinates and its Project keeps that playbook.
  const offersPlaybook =
    props.mode === THREAD_ROUTE.checkout &&
    targetPolicy === "same-thread" &&
    props.coordinator === true;
  const [playbookName, setPlaybookName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [taskPrompt, setTaskPrompt] = useState("");
  const [trigger, setTrigger] = useState<RoutineScheduleFormState>(() =>
    initialRoutineScheduleState(undefined, {
      kind: "weekly-local",
      weekdays: new Set([1, 2, 3, 4, 5]),
      timeZone: localTimeZone(),
    }),
  );
  const [missedRunPolicy, setMissedRunPolicy] = useState<AutomationMissedRunPolicy>("skip");
  const [issues, setIssues] = useState<ReadonlyArray<string>>([]);

  function submit() {
    const name = displayName.trim();
    const prompt = taskPrompt.trim();
    const schedule = routineScheduleFormValue(trigger);
    const found = [
      ...(name.length === 0 || name.length > MAX_AUTOMATION_NAME_LENGTH
        ? ["Name the automation."]
        : []),
      ...(prompt.length === 0 || prompt.length > MAX_AUTOMATION_PROMPT_LENGTH
        ? ["Say what each run should do."]
        : []),
      ...automationTriggerIssues(schedule),
    ];
    if (found.length > 0) {
      setIssues(found);
      return;
    }
    let request: AutomationThreadRoutineRequest;
    try {
      request = decodeAutomationThreadRoutineRequest({
        kind: "create-thread-routine",
        threadId: props.threadId,
        mode: props.mode,
        projectId: props.projectId,
        displayName: name,
        taskPrompt: prompt,
        trigger:
          schedule.kind === "weekly-local"
            ? { ...schedule, weekdays: [...schedule.weekdays].sort((a, b) => a - b) }
            : schedule,
        missedRunPolicy,
        ...(targetPolicy === "same-thread" ? { targetPolicy } : {}),
        ...(quietWhenNothingToDo && props.mode !== THREAD_ROUTE.text
          ? { quietWhenNothingToDo: true }
          : {}),
        ...(offersFreshSession && freshEachRun ? { sessionPolicy: "fresh-each-run" } : {}),
        ...(offersPlaybook && playbookName.trim().length > 0
          ? { playbookName: playbookName.trim() }
          : {}),
      });
    } catch {
      setIssues(["Check the schedule: it is not one an automation can use."]);
      return;
    }
    setIssues([]);
    props.onSubmit(request);
  }

  return (
    <form
      aria-label="New automation"
      className="environment-routine-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="automation-editor__field">
        <label htmlFor={ids.name}>Name</label>
        <OctantInput
          className="input"
          id={ids.name}
          onChange={(event) => setDisplayName(event.target.value)}
          type="text"
          value={displayName}
        />
      </div>
      <div className="automation-editor__field">
        <label htmlFor={ids.prompt}>Task for each run</label>
        <OctantTextarea
          className="textarea"
          id={ids.prompt}
          onChange={(event) => setTaskPrompt(event.target.value)}
          rows={2}
          value={taskPrompt}
        />
      </div>
      <div className="automation-editor__field">
        <label htmlFor={ids.target}>Each run</label>
        <OctantSelectField
          className="select"
          id={ids.target}
          onValueChange={(value) => {
            setTargetPolicy(value as AutomationThreadTargetPolicy);
            // A one-time turn in this thread is a follow-up, which has its own way in.
            if (value === "same-thread") {
              setTrigger((previous) =>
                previous.kind === "once" ? { ...previous, kind: "weekly-local" } : previous,
              );
            }
          }}
          options={[
            props.mode === THREAD_ROUTE.text
              ? {
                  id: "new-thread",
                  label: "Starts a new thread",
                  disabled: true,
                  disabledReason: "Create an automation that starts new threads in Automations.",
                }
              : { id: "new-thread", label: "Starts a new thread" },
            { id: "same-thread", label: "Continues in this thread" },
          ]}
          value={targetPolicy}
        />
      </div>
      {offersFreshSession ? (
        <div className="automation-editor__field automation-editor__confirmation">
          <OctantCheckbox
            checked={freshEachRun}
            id={ids.fresh}
            onChange={(event) => setFreshEachRun(event.target.checked)}
          />
          <label htmlFor={ids.fresh}>Start a fresh session each run</label>
        </div>
      ) : null}
      {props.mode !== THREAD_ROUTE.text ? (
        <QuietRoutineSetting checked={quietWhenNothingToDo} onChange={setQuietWhenNothingToDo} />
      ) : null}
      {offersPlaybook ? (
        <div className="automation-editor__field">
          <label htmlFor={ids.playbook}>Playbook to run (optional)</label>
          <OctantInput
            className="input"
            id={ids.playbook}
            maxLength={60}
            onChange={(event) => setPlaybookName(event.target.value)}
            placeholder="A playbook this coordinator keeps"
            type="text"
            value={playbookName}
          />
        </div>
      ) : null}
      <RoutineScheduleFields
        missedRunPolicy={missedRunPolicy}
        onMissedRunPolicyChange={setMissedRunPolicy}
        onTriggerChange={setTrigger}
        {...(targetPolicy === "same-thread"
          ? { onceUnavailableReason: "A one-time turn in this thread is a follow-up." }
          : {})}
        trigger={trigger}
      />
      {issues.length === 0 ? null : (
        /* ui-boundary-exception: inline-field-error */
        <ul className="environment-routine-form__issues" role="alert">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
      <p className="environment-follow-up-picker__note">
        {targetPolicy === "same-thread"
          ? freshEachRun
            ? props.mode === THREAD_ROUTE.text
              ? "Each run is a new turn in this thread on a fresh session. Your next message continues from the latest run."
              : "Each run is a new turn in this thread on a fresh session, at this thread's level when it runs. Your next message continues from the latest run."
            : props.mode === THREAD_ROUTE.text
              ? "Each run is a new turn in this thread with this task."
              : "Each run is a new turn in this thread with this task, at this thread's level when it runs."
          : "Each run starts a new thread in this Project with this task, asking first."}
      </p>
      <div className="environment-routine__actions">
        <OctantButton className="window-no-drag" disabled={props.busy} size="sm" type="submit">
          Create automation
        </OctantButton>
        <OctantButton
          className="window-no-drag"
          onClick={props.onClose}
          size="sm"
          type="button"
          variant="ghost"
        >
          Close
        </OctantButton>
      </div>
    </form>
  );
}
