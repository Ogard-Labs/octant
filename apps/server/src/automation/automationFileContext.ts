import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  AUTOMATION_DISPATCH_PROMPT_MAX_CHARS,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  isAutomationThreadRun,
  type AutomationRun,
  type AutomationThreadRun,
  type AutomationFileArrivalReceipt,
  type AutomationIntegrationEvent,
  type AutomationIntegrationEventReceipt,
} from "@octant/contracts";
import { fillWebhookPlaceholders } from "@octant/domain";
import {
  frameExternalContentForModel,
  type FramedExternalContent,
} from "../context/externalContentFraming";

export interface AutomationFileContext {
  readonly referenceId: string;
  readonly content: FramedExternalContent;
}

export function automationCodeInputDirectory(run: AutomationRun): string {
  return `octant-routine-inputs/${run.id}`;
}

export function automationRunFileSource(
  run: AutomationRun,
): AutomationFileArrivalReceipt | undefined {
  return run.occurrence.kind === "file-arrival"
    ? run.occurrence.source
    : run.occurrence.kind === "manual"
      ? run.occurrence.fileSource
      : undefined;
}

export function automationRunEventSource(
  run: AutomationRun,
): AutomationIntegrationEventReceipt | undefined {
  return run.occurrence.kind === "integration-event"
    ? run.occurrence.source
    : run.occurrence.kind === "manual"
      ? run.occurrence.eventSource
      : undefined;
}

/** Immutable bounded filename data; the person's instruction remains the fixed task. */
export function automationFileContext(run: AutomationRun): AutomationFileContext | undefined {
  if (!isAutomationThreadRun(run)) return undefined;
  const eventSource = automationRunEventSource(run);
  if (eventSource !== undefined) {
    const framed = (event: AutomationIntegrationEvent) =>
      frameExternalContentForModel({
        origin: "external-content",
        sourceLabel: "routine-integration-event",
        body: JSON.stringify({
          source:
            run.definitionSnapshot.trigger.kind === "integration-event"
              ? run.definitionSnapshot.trigger.sourceLabel
              : "Integration event",
          event,
          observedAt: eventSource.checkpoint.observedAt,
        }),
        section: "workspace-context",
      });
    // The task and the framed event together stay within the prompt's bound:
    // the event's data loses its end first, marked, and the run still starts.
    // The 2 is the "\n\n" `automationDispatchPromptText` puts between them, so
    // a task at its 8,192-character bound leaves 111,806 for the event.
    const room =
      AUTOMATION_DISPATCH_PROMPT_MAX_CHARS - run.definitionSnapshot.taskPrompt.length - 2;
    // Every cut starts from the delivery's own data, so the marker counts all
    // that was left out, and the last round keeps none of it. The first round
    // already fits: each raw character left out removes at least one framed
    // one, except a split surrogate pair, which adds at most 5, and a cut that
    // ends a word such as `<<<OCTANT_EXTERNAL_DATAX` before its last letter, so
    // the marker's `[` makes it a delimiter whose `<<<` escapes into 9 more.
    // The 64 spare characters cover those and the marker's at most 24.
    const original = eventSource.event.data;
    let keep = original.length;
    let content = framed(eventSource.event);
    for (let round = 0; content.text.length > room && keep > 0; round += 1) {
      keep = round < 3 ? Math.max(0, keep - (content.text.length - room) - 64) : 0;
      content = framed({
        ...eventSource.event,
        data: `${original.slice(0, keep)}[cut: ${original.length - keep} characters]`,
      });
    }
    return { referenceId: `automation-event:${run.occurrenceKey}`, content };
  }
  const source = automationRunFileSource(run);
  if (source === undefined || run.definitionSnapshot.trigger.kind !== "file-arrival")
    return undefined;
  const directory =
    run.definitionSnapshot.mode === THREAD_ROUTE.checkout
      ? automationCodeInputDirectory(run)
      : run.definitionSnapshot.trigger.directory;
  const all = source.files;
  const observedAt = source.checkpoint.observedAt;
  const files: string[] = [];
  const body = () =>
    JSON.stringify({
      directory,
      pathsRelativeTo: "input-directory",
      files,
      omittedFiles: all.length - files.length,
      observedAt,
    });
  for (const path of all) {
    files.push(path);
    if (body().length > 4_096) {
      files.pop();
      break;
    }
  }
  return {
    referenceId: `automation-file-batch:${run.occurrenceKey}`,
    content: frameExternalContentForModel({
      origin: "external-content",
      sourceLabel: "file-arrival-routine",
      body: body(),
      section: "workspace-context",
    }),
  };
}

/**
 * A webhook routine's task with its placeholders filled from the run's
 * delivery, each value framed as untrusted data; nothing for another run, or
 * a task that names no placeholder. A run started by hand with no delivery
 * fills none, and says so, so no placeholder reaches the agent raw.
 */
export function automationWebhookTask(run: AutomationThreadRun): string | undefined {
  const trigger = run.definitionSnapshot.trigger;
  if (
    trigger.kind !== "integration-event" ||
    trigger.integrationId !== AUTOMATION_WEBHOOK_INTEGRATION_ID
  )
    return undefined;
  const source = automationRunEventSource(run);
  return fillWebhookPlaceholders(
    run.definitionSnapshot.taskPrompt,
    source?.event.data,
    (value) =>
      frameExternalContentForModel({
        origin: "external-content",
        sourceLabel: "webhook-field",
        body: value,
        section: "workspace-context",
      }).text,
  );
}

/**
 * The outside data a run's turn carries beside its task. A webhook task that
 * names placeholders already holds the values it asked for, so only they reach
 * the run, never the whole delivery.
 */
export function automationTurnExternalData(
  run: AutomationThreadRun,
): AutomationFileContext | undefined {
  return automationWebhookTask(run) === undefined ? automationFileContext(run) : undefined;
}

/** The task as the run's first turn carries it. */
export function automationTurnTask(run: AutomationThreadRun): string {
  return automationWebhookTask(run) ?? run.definitionSnapshot.taskPrompt;
}

export function automationDispatchPromptText(run: AutomationThreadRun): string {
  const context = automationTurnExternalData(run);
  const task = automationTurnTask(run);
  return context === undefined ? task : `${task}\n\n${context.content.text}`;
}
