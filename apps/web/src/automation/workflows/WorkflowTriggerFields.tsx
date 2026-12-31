import {
  MAX_AUTOMATION_FILE_ACTIVITY_WINDOW,
  decodeAutomationRunNowRequestId,
  automationFileActivityWindowLimit,
  type AutomationEventSourceChoice,
  type AutomationFinishWaitTargetCandidate,
} from "@octant/contracts";
import type { AutomationClient } from "@octant/client-runtime";
import {
  decodeScriptedWorkflowProposedSchedules,
  decodeScriptedWorkflowTriggerChoices,
  type ScriptedWorkflowTriggerChoices,
  type ScriptedWorkflowTriggerControl,
  type ScriptedWorkflowTriggerView,
} from "@octant/contracts/scripted-workflow-triggers";
import { routineFolderWords } from "@octant/domain/routine-presentation";
import { useEffect, useId, useState } from "react";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import {
  automationFinishWaitSummary,
  automationTriggerSummary,
} from "@octant/domain/automation-center-model";
import {
  routineFileSourceAwaitsReview,
  routineFileSourceLabel,
} from "@octant/domain/routine-file-source-presentation";
import {
  initialRoutineScheduleState,
  routineScheduleFormValue,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import { webhookConditionIssues } from "@octant/domain/webhook-condition-form";
import { EVENT_SOURCE_PHASES } from "../eventSourcePhases";
import { RoutineScheduleFields } from "../RoutineScheduleFields";
import type { WorkflowCommandOutcome } from "./workflowLoads";

type Choice = ScriptedWorkflowTriggerChoices[number];
type RoutineTriggerClient = Pick<AutomationClient, "eventSources" | "listFinishWaitTargets">;

export function workflowTriggerLabel(trigger: Choice["trigger"]): string {
  switch (trigger.kind) {
    case "once":
      return `Once on ${trigger.at.replace("T", " ")}`;
    case "interval":
      return `Every ${String(trigger.minutes)} minutes`;
    case "weekly-local":
      return `Weekly at ${trigger.localTime} · ${trigger.weekdays.map((day) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][day - 1]).join(", ")}`;
    case "file-arrival":
      return `Files in ${routineFolderWords(trigger.directory)}`;
    case "integration-event":
      return trigger.sourceLabel ?? trigger.integrationId;
    case "thread-finished":
      return trigger.condition === "done" ? "When a thread is settled" : "When a turn finishes";
  }
}

function proposedSchedules(declaration: unknown) {
  if (declaration === null || typeof declaration !== "object" || !("triggers" in declaration))
    return [];
  try {
    return decodeScriptedWorkflowProposedSchedules(declaration.triggers);
  } catch {
    return [];
  }
}

function scheduleFromFields(form: RoutineScheduleFormState): unknown {
  const trigger = routineScheduleFormValue(form);
  switch (trigger.kind) {
    case "once":
      return { kind: trigger.kind, at: form.onceLocal };
    case "interval":
      return { kind: trigger.kind, minutes: trigger.intervalMinutes };
    case "weekly-local":
      return { kind: trigger.kind, weekdays: trigger.weekdays, localTime: trigger.localTime };
    default:
      return trigger;
  }
}

export function WorkflowTriggerFields(props: {
  readonly declaration: unknown;
  readonly view: ScriptedWorkflowTriggerView | undefined;
  readonly value: ScriptedWorkflowTriggerChoices;
  readonly onChange: (next: ScriptedWorkflowTriggerChoices) => void;
  readonly client?: RoutineTriggerClient;
  readonly onControl?: (control: ScriptedWorkflowTriggerControl) => Promise<WorkflowCommandOutcome>;
  readonly onRepair?: () => Promise<WorkflowCommandOutcome>;
}) {
  const fieldId = useId();
  const { onControl } = props;
  const [adding, setAdding] = useState<"routine" | "finish" | undefined>();
  const [form, setForm] = useState(() => initialRoutineScheduleState(undefined));
  const [saveAttempts, setSaveAttempts] = useState(0);
  const [missed, setMissed] = useState<"skip" | "run-once">("skip");
  const [eventSources, setEventSources] = useState<ReadonlyArray<AutomationEventSourceChoice>>([]);
  const [targets, setTargets] = useState<ReadonlyArray<AutomationFinishWaitTargetCandidate>>([]);
  const [targetKey, setTargetKey] = useState("");
  const [condition, setCondition] = useState("turn-finished");
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [editingInput, setEditingInput] = useState<{
    readonly index: number;
    readonly text: string;
  }>();
  const keyOf = (target: AutomationFinishWaitTargetCandidate) =>
    JSON.stringify([target.memberId, target.threadId]);
  const target = targets.find((entry) => keyOf(entry) === targetKey);
  const selectedLabel = (choice: Choice) => {
    if (choice.trigger.kind !== "thread-finished") return workflowTriggerLabel(choice.trigger);
    const trigger = choice.trigger;
    const saved = targets.find(
      ({ threadId, memberId }) =>
        threadId === trigger.targetThreadId && memberId === trigger.targetMemberId,
    );
    return saved === undefined
      ? workflowTriggerLabel(trigger)
      : `${workflowTriggerLabel(trigger)} · ${saved.title}`;
  };

  useEffect(() => {
    if (adding === undefined) return;
    const abort = new AbortController();
    if (adding === "routine") {
      void props.client
        ?.eventSources?.(abort.signal)
        .then((choices) => {
          if (!abort.signal.aborted) setEventSources(choices);
        })
        .catch(() => {
          if (!abort.signal.aborted) setNotice("Could not load connected event sources.");
        });
    }
    if (adding === "finish") {
      void props.client
        ?.listFinishWaitTargets?.(abort.signal)
        .then((response) => {
          if (!abort.signal.aborted) setTargets(response.targets);
        })
        .catch(() => {
          if (!abort.signal.aborted) setNotice("Could not load the threads you can wait for.");
        });
    }
    return () => abort.abort();
  }, [adding, props.client]);

  const apply = (value: unknown): boolean => {
    try {
      props.onChange(decodeScriptedWorkflowTriggerChoices(value));
      setNotice(undefined);
      return true;
    } catch {
      setNotice("Check the trigger fields and enter valid JSON for fixed input.");
      return false;
    }
  };
  const add = (trigger: unknown, missedRunPolicy = missed) => {
    if (apply([...props.value, { trigger, missedRunPolicy }])) setAdding(undefined);
  };
  const act = async (operation: () => Promise<WorkflowCommandOutcome>) => {
    setBusy(true);
    setNotice(undefined);
    try {
      const outcome = await operation();
      if (outcome.status === "lost")
        setNotice("Octant did not respond. Refresh the trigger before retrying.");
      if (outcome.status === "refused") setNotice(outcome.message ?? "Octant refused this change.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="workflow-sheet__section" aria-label="Workflow triggers">
      <h3>Triggers</h3>
      {props.view?.timeZone === undefined ? (
        <p className="workflow-sheet__note">
          Schedules use the time zone of the computer running this workflow.
        </p>
      ) : (
        <p className="workflow-sheet__note">Schedule time zone {props.view.timeZone}</p>
      )}
      {notice === undefined ? null : <OctantAlert tone="warning">{notice}</OctantAlert>}
      {props.view?.incomplete === true ? (
        <OctantAlert
          tone="warning"
          action={
            props.onRepair === undefined ? undefined : (
              <OctantButton
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  if (props.onRepair !== undefined) void act(props.onRepair);
                }}
              >
                Repair triggers
              </OctantButton>
            )
          }
        >
          Triggers incomplete
        </OctantAlert>
      ) : null}
      {proposedSchedules(props.declaration).map((trigger, index) =>
        props.value.some(
          (choice) => JSON.stringify(choice.trigger) === JSON.stringify(trigger),
        ) ? null : (
          <div className="workflow-sheet__trigger" key={index}>
            <span>{workflowTriggerLabel(trigger)}</span>
            <OctantButton variant="secondary" size="sm" onClick={() => add(trigger, "skip")}>
              Use proposed schedule
            </OctantButton>
          </div>
        ),
      )}
      {props.value.length === 0 ? (
        <p className="workflow-sheet__note">No triggers configured.</p>
      ) : (
        <ul className="workflow-sheet__triggers">
          {props.value.map((choice, index) => (
            <li key={index} className="workflow-sheet__trigger">
              <strong>{selectedLabel(choice)}</strong>
              {choice.input === undefined ? null : (
                <details>
                  <summary>Reviewed fixed input</summary>
                  <pre className="workflow-sheet__code">
                    {JSON.stringify(choice.input, null, 2)}
                  </pre>
                </details>
              )}
              {editingInput?.index === index ? (
                <>
                  <label htmlFor={fieldId}>Fixed input (JSON)</label>
                  <OctantTextarea
                    id={fieldId}
                    value={editingInput.text}
                    onChange={(event) => setEditingInput({ index, text: event.target.value })}
                  />
                  <OctantButton
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      try {
                        const input: unknown = JSON.parse(editingInput.text);
                        if (
                          apply(
                            props.value.map((entry, position) =>
                              position === index ? { ...entry, input } : entry,
                            ),
                          )
                        ) {
                          setEditingInput(undefined);
                        }
                      } catch {
                        setNotice("Fixed input must be valid JSON.");
                      }
                    }}
                  >
                    Set input
                  </OctantButton>
                  <OctantButton
                    size="sm"
                    variant="secondary"
                    onClick={() => setEditingInput(undefined)}
                  >
                    Cancel input edit
                  </OctantButton>
                </>
              ) : (
                <>
                  <OctantButton
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setEditingInput({
                        index,
                        text: JSON.stringify(
                          choice.input === undefined ? {} : choice.input,
                          null,
                          2,
                        ),
                      })
                    }
                  >
                    Fixed input
                  </OctantButton>
                  <OctantButton
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      props.onChange(props.value.filter((_, position) => position !== index))
                    }
                  >
                    Remove
                  </OctantButton>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {props.view?.bindings.map((binding) => (
        <BoundTriggerControls
          binding={binding}
          busy={busy}
          key={`${binding.id}:${String(binding.version)}`}
          onControl={
            onControl === undefined ? undefined : (control) => void act(() => onControl(control))
          }
        />
      ))}
      {adding === undefined ? (
        <div className="workflow-sheet__trigger-actions">
          <OctantButton size="sm" variant="secondary" onClick={() => setAdding("routine")}>
            Add trigger
          </OctantButton>
          <OctantButton size="sm" variant="secondary" onClick={() => setAdding("finish")}>
            Add thread-finished trigger
          </OctantButton>
        </div>
      ) : (
        <div className="workflow-sheet__section">
          {adding === "routine" ? (
            <RoutineScheduleFields
              allowFileArrivals
              allowIntegrationEvents
              eventSources={eventSources}
              missedRunPolicy={missed}
              onMissedRunPolicyChange={setMissed}
              onTriggerChange={setForm}
              saveAttempts={saveAttempts}
              trigger={form}
              workflow
            />
          ) : (
            <>
              <OctantSelectField
                aria-label="Thread to watch"
                onValueChange={setTargetKey}
                options={targets.map((entry) => ({
                  id: keyOf(entry),
                  label:
                    entry.memberName === undefined
                      ? entry.title
                      : `${entry.title} · ${entry.memberName}`,
                }))}
                placeholder="Choose a thread"
                value={targetKey}
              />
              <OctantSelectField
                aria-label="Finish condition"
                onValueChange={setCondition}
                options={[
                  { id: "turn-finished", label: "Turn finishes" },
                  { id: "done", label: "Thread settles" },
                ]}
                value={condition}
              />
            </>
          )}
          <div className="workflow-sheet__trigger-actions">
            <OctantButton
              size="sm"
              variant="secondary"
              onClick={() => {
                if (adding === "routine") {
                  // The condition itself says what it lacks.
                  if (webhookConditionIssues(form).length > 0)
                    setSaveAttempts((count) => count + 1);
                  else add(scheduleFromFields(form));
                }
                if (adding === "finish" && target !== undefined)
                  add(
                    {
                      kind: "thread-finished",
                      targetThreadId: target.threadId,
                      targetProjectId: target.projectId,
                      targetMode: target.mode,
                      ...(target.memberId === undefined ? {} : { targetMemberId: target.memberId }),
                      condition,
                    },
                    "run-once",
                  );
              }}
              disabled={adding === "finish" && target === undefined}
            >
              Add to review
            </OctantButton>
            <OctantButton size="sm" variant="ghost" onClick={() => setAdding(undefined)}>
              Cancel
            </OctantButton>
          </div>
        </div>
      )}
    </section>
  );
}

function BoundTriggerControls(props: {
  readonly binding: ScriptedWorkflowTriggerView["bindings"][number];
  readonly busy: boolean;
  readonly onControl: ((control: ScriptedWorkflowTriggerControl) => void) | undefined;
}) {
  const [review, setReview] = useState(false);
  const [clearing, setClearing] = useState(false);
  const { binding, onControl } = props;
  const base = { automationId: binding.id, expectedVersion: binding.version };
  const file = binding.fileSource;
  const event = binding.eventSource;
  const repairFolder = file?.reason === "source-changed" || file?.reason === "authority-changed";
  const wait = binding.finishWait;
  const limit = automationFileActivityWindowLimit(file ?? {});
  const rearm = (disposition: "skip" | "run-once") => {
    if (file?.sourceIdentity === undefined || file.reviewDigest === undefined) return;
    onControl?.({
      ...base,
      kind: "rearm-file-automation",
      sourceIdentity: file.sourceIdentity,
      observationRevision: file.observationRevision,
      batchDigest: file.reviewDigest,
      disposition,
    });
    setReview(false);
  };
  return (
    <div className="workflow-sheet__trigger">
      <span>{automationTriggerSummary(binding.trigger)}</span>
      {event === undefined ? null : (
        <>
          <span>{EVENT_SOURCE_PHASES[event.phase].label}</span>
          {onControl !== undefined && (event.phase === "held" || event.phase === "needs-rearm") ? (
            <>
              <OctantButton
                size="sm"
                variant="secondary"
                disabled={props.busy}
                onClick={() => setReview(!review)}
              >
                {review ? "Cancel" : "Review event source"}
              </OctantButton>
              {review ? (
                <>
                  <p>
                    {event.reason === "source-changed"
                      ? "The connection changed. Check the account and source before continuing. "
                      : ""}
                    Turning it on again starts a new count of runs. It skips {event.pendingCount}{" "}
                    {event.pendingCount === 1 ? "event that waits" : "events that wait"} and what is
                    already at the source.
                  </p>
                  <OctantButton
                    size="sm"
                    variant="secondary"
                    disabled={props.busy}
                    onClick={() => {
                      onControl({
                        ...base,
                        kind: "repair-trigger-source",
                        sourceIdentity: event.sourceIdentity,
                        observationRevision: event.observationRevision,
                      });
                      setReview(false);
                    }}
                  >
                    Turn on and skip the events that wait
                  </OctantButton>
                </>
              ) : null}
            </>
          ) : null}
        </>
      )}
      {file === undefined || onControl === undefined ? null : (
        <>
          <span>
            {repairFolder ? "Folder changed" : routineFileSourceLabel(file)} ·{" "}
            {file.remainingStarts} {file.remainingStarts === 1 ? "run" : "runs"} left
          </span>
          {repairFolder ? (
            <>
              <p>
                The folder or its access changed. Check the current folder before reviewing any new
                batch.
              </p>
              <OctantButton
                size="sm"
                variant="secondary"
                disabled={props.busy || file.sourceIdentity === undefined}
                onClick={() => {
                  if (file.sourceIdentity !== undefined)
                    onControl({
                      ...base,
                      kind: "repair-trigger-source",
                      sourceIdentity: file.sourceIdentity,
                      observationRevision: file.observationRevision,
                    });
                }}
              >
                Repair folder
              </OctantButton>
            </>
          ) : file.reviewDigest === undefined || !routineFileSourceAwaitsReview(file) ? null : (
            <OctantButton
              size="sm"
              variant="secondary"
              disabled={props.busy}
              onClick={() => setReview(!review)}
            >
              Review and turn on again
            </OctantButton>
          )}
          {review ? (
            <>
              <ul>
                {file.heldFiles.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
              {binding.omittedHeldFiles === undefined ? null : (
                <p>
                  {binding.omittedHeldFiles} more{" "}
                  {binding.omittedHeldFiles === 1 ? "file" : "files"} in this batch. Both actions
                  apply to the entire batch.
                </p>
              )}
              <OctantButton
                size="sm"
                variant="secondary"
                disabled={props.busy}
                onClick={() => rearm("skip")}
              >
                Skip these changes and turn on
              </OctantButton>
              <OctantButton
                size="sm"
                variant="secondary"
                disabled={props.busy || file.heldFiles.length === 0}
                onClick={() => rearm("run-once")}
              >
                Run once and turn on
              </OctantButton>
            </>
          ) : null}
          <span>
            {String(file.activityWindowRuns ?? 0)} of {limit} runs in activity history
          </span>
          {limit >= MAX_AUTOMATION_FILE_ACTIVITY_WINDOW ? null : (
            <OctantButton
              size="sm"
              disabled={props.busy}
              variant="secondary"
              onClick={() =>
                onControl({
                  ...base,
                  kind: "change-file-automation-activity-window",
                  change: {
                    kind: "raise",
                    activityWindowLimit: Math.min(limit * 2, MAX_AUTOMATION_FILE_ACTIVITY_WINDOW),
                  },
                })
              }
            >
              Raise activity limit
            </OctantButton>
          )}
          <OctantButton
            size="sm"
            variant="secondary"
            disabled={props.busy}
            onClick={() => setClearing(!clearing)}
          >
            Clear activity history
          </OctantButton>
          {clearing ? (
            <OctantButton
              size="sm"
              variant="destructive"
              onClick={() => {
                onControl({
                  ...base,
                  kind: "change-file-automation-activity-window",
                  change: { kind: "clear" },
                });
                setClearing(false);
              }}
            >
              Confirm clear activity history
            </OctantButton>
          ) : null}
        </>
      )}
      {wait === undefined || onControl === undefined ? null : (
        <>
          <span>{automationFinishWaitSummary(wait)}</span>
          {wait.state === "armed" || wait.state === "missed" ? (
            <OctantButton
              size="sm"
              disabled={props.busy}
              variant="secondary"
              onClick={() =>
                onControl({ ...base, kind: "cancel-finish-wait", waitId: wait.waitId })
              }
            >
              Cancel wait
            </OctantButton>
          ) : null}
          {wait.state === "missed" ? (
            <OctantButton
              size="sm"
              variant="secondary"
              disabled={props.busy}
              onClick={() =>
                onControl({
                  ...base,
                  kind: "run-missed-finish-wait",
                  waitId: wait.waitId,
                  runNowRequestId: decodeAutomationRunNowRequestId(crypto.randomUUID()),
                })
              }
            >
              Run now
            </OctantButton>
          ) : null}
          {wait.state === "armed" || binding.trigger.kind !== "thread-finished" ? null : (
            <OctantButton
              size="sm"
              disabled={props.busy}
              variant="secondary"
              onClick={() => onControl({ ...base, kind: "arm-finish-wait" })}
            >
              Wait again
            </OctantButton>
          )}
        </>
      )}
    </div>
  );
}
