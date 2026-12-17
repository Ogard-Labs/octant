import type { AutomationRun, AutomationTrigger } from "@octant/contracts";
import {
  MAX_SCRIPTED_WORKFLOW_TRIGGER_ORIGIN_BYTES,
  MAX_SCRIPTED_WORKFLOW_TITLE_BYTES,
  MAX_SCRIPTED_WORKFLOW_VALUE_BYTES,
  scriptedWorkflowJsonBytes,
  type ScriptedWorkflowTriggerOrigin,
} from "@octant/contracts/scripted-workflows";
import { validateJsonAgainstSchema } from "@octant/domain";
import {
  canonicalizeScriptedWorkflowJson,
  isScriptedWorkflowDrainObligation,
} from "@octant/domain/scripted-workflow-policy";
import {
  automationRunEventSource,
  automationRunFileSource,
} from "../automation/automationFileContext";
import {
  fitRedactedText,
  redactScriptedWorkflowText,
  redactScriptedWorkflowValue,
} from "./scriptedWorkflowRedaction";

export function checkWorkflowTriggerInput(
  declaration: unknown,
  input: unknown,
):
  | { readonly status: "valid"; readonly input: unknown }
  | { readonly status: "invalid"; readonly message: string } {
  const canonical = canonicalizeScriptedWorkflowJson(input);
  if (canonical.status !== "canonical") {
    return { status: "invalid", message: "Trigger input must be JSON." };
  }
  const redacted = redactScriptedWorkflowValue(input);
  if (redacted.status !== "redacted" || redacted.withheld) {
    return { status: "invalid", message: "Trigger input cannot contain a secret." };
  }
  if (scriptedWorkflowJsonBytes(redacted.value) > MAX_SCRIPTED_WORKFLOW_VALUE_BYTES) {
    return { status: "invalid", message: "Trigger input exceeds 64 KiB." };
  }
  const schema =
    declaration !== null && typeof declaration === "object" && "input" in declaration
      ? declaration.input
      : undefined;
  if (schema !== null && typeof schema === "object" && !Array.isArray(schema)) {
    const checked = validateJsonAgainstSchema(
      redacted.value,
      Object.fromEntries(Object.entries(schema)),
    );
    if (!checked.ok) return { status: "invalid", message: checked.errors.join(" ") };
  }
  return { status: "valid", input: redacted.value };
}

/** Use only the observed data captured by the occurrence. Trim after redaction. */
export function workflowTriggerOrigin(
  run: AutomationRun,
): ScriptedWorkflowTriggerOrigin | undefined {
  const occurrence = run.occurrence;
  if (occurrence.kind === "scheduled") {
    return {
      kind: "trigger",
      trigger: occurrence.triggerKind,
      scheduledAt: occurrence.scheduledAt,
    };
  }
  if (occurrence.kind === "thread-finished") {
    const trigger = run.definitionSnapshot.trigger;
    const projectId =
      occurrence.targetProjectId ??
      (trigger.kind === "thread-finished" ? trigger.targetProjectId : undefined);
    return {
      kind: "trigger",
      trigger: "thread-finished",
      thread: {
        id: String(occurrence.targetThreadId),
        finishedAt: occurrence.finishedAt,
        ...(projectId === undefined ? {} : { projectId }),
        ...(occurrence.targetMemberId === undefined
          ? {}
          : { hostId: String(occurrence.targetMemberId) }),
      },
    };
  }
  const source = automationRunFileSource(run);
  if (source !== undefined) {
    const wanted = new Set(source.files);
    const files = [];
    let room = MAX_SCRIPTED_WORKFLOW_TRIGGER_ORIGIN_BYTES - 1_024;
    for (const file of source.checkpoint.baseline) {
      if (!wanted.has(file.path)) continue;
      const redacted = { ...file, path: redactScriptedWorkflowText(file.path) };
      const bytes = scriptedWorkflowJsonBytes(redacted) + 1;
      if (bytes > room) break;
      files.push(redacted);
      room -= bytes;
    }
    return {
      kind: "trigger",
      trigger: "file-arrival",
      files,
      omittedFiles: wanted.size - files.length,
    };
  }
  const event = automationRunEventSource(run)?.event;
  if (event === undefined) return undefined;
  const { url, data: original, ...details } = event;
  const redacted = redactScriptedWorkflowText(original);
  const data = fitRedactedText(redacted, MAX_SCRIPTED_WORKFLOW_TRIGGER_ORIGIN_BYTES - 8_192);
  const safeUrl = url === undefined ? undefined : redactScriptedWorkflowText(url).slice(0, 512);
  return {
    kind: "trigger",
    trigger: "integration-event",
    event: {
      ...details,
      id: redactScriptedWorkflowText(event.id).slice(0, 256),
      label: redactScriptedWorkflowText(event.label).slice(0, 256),
      ...(safeUrl?.startsWith("https://") === true ? { url: safeUrl } : {}),
      data,
    },
    omittedDataCharacters: redacted.length - data.length,
  };
}

/** A run row names the reviewed source without needing the routine's history. */
export function workflowRunTriggerLabel(trigger: AutomationTrigger): string {
  switch (trigger.kind) {
    case "once":
      return "One-time schedule";
    case "interval":
      return trigger.intervalMinutes === 1
        ? "Every minute"
        : `Every ${trigger.intervalMinutes} minutes`;
    case "weekly-local":
      return `Weekly at ${trigger.localTime} (${trigger.timeZone})`;
    case "file-arrival":
      return fitRedactedText(`Files in ${trigger.directory}`, MAX_SCRIPTED_WORKFLOW_TITLE_BYTES);
    case "integration-event":
      return fitRedactedText(
        trigger.sourceLabel ?? "Integration event",
        MAX_SCRIPTED_WORKFLOW_TITLE_BYTES,
      );
    case "thread-finished":
      return trigger.condition === "done" ? "Thread marked Done" : "Thread finished";
  }
}

/** A missing root or child must hold the source, including after an erasure. */
export function workflowHandoffActivity(
  run: AutomationRun,
  readRun: (
    runId: string,
  ) => import("@octant/domain/scripted-workflow-policy").ScriptedWorkflowFoldedRun | undefined,
  processOutstanding: (runId: string) => boolean,
): "quiet" | "busy" | "unknown" {
  if (run.workflowHandoff === undefined) {
    return run.definitionSnapshot.targetPolicy === "workflow-run" && run.lifecycle === "completed"
      ? "unknown"
      : "quiet";
  }
  const root = String(run.workflowHandoff.workflowRunId);
  const pending = [root];
  const visited = new Set<string>();
  let busy = false;
  for (const id of pending) {
    if (visited.has(id)) continue;
    visited.add(id);
    const workflow = readRun(id);
    if (
      workflow === undefined ||
      workflow.conflict !== undefined ||
      String(workflow.started.rootRunId) !== root
    )
      return "unknown";
    if (workflow.ended === undefined || processOutstanding(id)) busy = true;
    for (const step of workflow.steps) {
      for (const attempt of step.attempts) {
        // A cancelled attempt or one superseded by Run again can leave a
        // process behind even after the workflow and its worker have ended.
        const progress = attempt.command?.progress;
        if (
          progress?.stage === "uncertain" ||
          (progress?.stage === "ended" && progress.result.cleanupUncertain)
        )
          return "unknown";
        if (progress?.stage === "claimed" || progress?.stage === "spawned") {
          if (workflow.ended !== undefined || attempt.settled !== undefined) return "unknown";
          busy = true;
        }
        for (const claim of attempt.claims) {
          if (
            claim.conflict !== undefined ||
            (claim.uncertain !== undefined && claim.ended === undefined)
          )
            return "unknown";
          if (claim.identity.mode === "child") pending.push(String(claim.identity.childRunId));
          else if (isScriptedWorkflowDrainObligation(claim)) busy = true;
        }
      }
    }
  }
  return busy ? "busy" : "quiet";
}
