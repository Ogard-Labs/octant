import { useId, useState } from "react";
import type {
  AutomationThreadDefinition,
  AutomationEventSourceCheckpoint,
} from "@octant/contracts";
import { AUTOMATION_WEBHOOK_INTEGRATION_ID } from "@octant/contracts/automation";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { PageSection } from "../surface/PageSection";
import { StateCell } from "../surface/SurfaceTableCells";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import {
  automationAuthoritySummary,
  type AutomationFormatOptions,
} from "@octant/domain/automation-center-model";
import { intervalCadence } from "@octant/domain/routine-presentation";
import { automationDraftOfDefinition } from "@octant/domain/automation-editor-form";
import type { AutomationCenterController } from "./useAutomationCenterController";
import {
  AutomationWebhookDeliveries,
  type LoadWebhookDeliveries,
} from "./AutomationWebhookDeliveries";

function notRunSentence(count: number, integrationId: string): string {
  if (integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID)
    return `${count} ${count === 1 ? "delivery" : "deliveries"} did not start a run since this automation was last turned on: they did not match its conditions, were too old, repeated an earlier one, or folded into a later one.`;
  return `${count} ${count === 1 ? "event" : "events"} did not start a run since this automation was last turned on, because they did not match it.`;
}

/** What a source is doing, as the states of every list are drawn. */
const SOURCE_PHASES: Readonly<
  Record<AutomationEventSourceCheckpoint["phase"], StatusPresentation>
> = {
  arming: { tone: "progress", glyph: "spinner", label: "Noting what is there" },
  watching: { tone: "positive", glyph: "check-circle", label: "Watching" },
  held: { tone: "held", glyph: "shield", label: "Held for your review" },
  unavailable: { tone: "negative", glyph: "cross", label: "Unavailable" },
  "needs-rearm": { tone: "held", glyph: "pause", label: "Stopped until you turn it on again" },
};

export function AutomationEventSourceStatus(props: {
  readonly automation: AutomationThreadDefinition;
  readonly source: AutomationEventSourceCheckpoint | undefined;
  /** Events the source left out while the routine watched, since it was last armed. */
  readonly notRun?: number;
  /** Reads a webhook routine's recent deliveries; absent where the host offers none. */
  readonly webhookDeliveries?: LoadWebhookDeliveries;
  readonly format?: AutomationFormatOptions;
  readonly execute: AutomationCenterController["execute"];
  readonly refresh: () => void;
}) {
  const titleId = useId();
  const [review, setReview] = useState<AutomationThreadDefinition>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const { automation, source } = props;
  if (automation.trigger.kind !== "integration-event") return null;
  const stale = review !== undefined && review.version !== automation.version;
  const deliveries =
    automation.trigger.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID
      ? props.webhookDeliveries
      : undefined;
  const refresh = (
    <OctantButton
      aria-label="Refresh event status"
      size="sm"
      type="button"
      variant="ghost"
      onClick={() => {
        setUnconfirmed(false);
        props.refresh();
      }}
    >
      Refresh
    </OctantButton>
  );
  async function rearm() {
    if (review === undefined || busy || stale || unconfirmed) return;
    setBusy(true);
    const result = await props.execute(
      {
        kind: "update-automation",
        automationId: review.id,
        expectedVersion: review.version,
        definition: automationDraftOfDefinition(review),
        rearmEvents: true,
      },
      "Held events skipped. The automation is ready again with a fresh baseline.",
    );
    setBusy(false);
    if (result.kind === "automation-updated") {
      setReview(undefined);
      return;
    }
    setUnconfirmed(true);
    setMessage(
      "Octant could not confirm that the automation is on again. Refresh it and its history before you choose again.",
    );
  }
  return (
    <section aria-label="Event input status" className="automation-events">
      <PageSection actions={refresh} label="Events">
        <dl className="automation-detail__facts">
          <div>
            <dt>Source</dt>
            <dd className="automation-events__source">
              {automation.trigger.sourceLabel ?? "Integration events"}
              <StateCell
                state={
                  automation.lifecycle === "enabled"
                    ? SOURCE_PHASES[source?.phase ?? "arming"]
                    : { tone: "neutral", glyph: "pause", label: "Paused" }
                }
              />
            </dd>
          </div>
          <div>
            <dt>Checked</dt>
            <dd>{intervalCadence(automation.trigger.pollMinutes)}</dd>
          </div>
          <div>
            <dt>Runs</dt>
            <dd>
              {automation.trigger.automaticStartLimit === undefined
                ? "No limit on runs."
                : `Stops after ${String(automation.trigger.automaticStartLimit)} runs, with ${String(Math.max(0, automation.trigger.automaticStartLimit - (source?.automaticStarts ?? 0)))} left.`}
            </dd>
          </div>
          {props.notRun === undefined || props.notRun === 0 ? null : (
            <div>
              <dt>Left out</dt>
              <dd>{notRunSentence(props.notRun, automation.trigger.integrationId)}</dd>
            </div>
          )}
        </dl>
      </PageSection>
      {source?.reason === undefined ? null : (
        <p role="status">
          {source.reason === "busy-input"
            ? "Events arrived during automation activity and need review."
            : source.reason === "activity-history-limit"
              ? "This automation may still be active. Finish and review its threads and agents. If its history is full, archive it and make a new one."
              : source.reason === "routine-output"
                ? "Events may come from automation output and need review."
                : source.reason === "automatic-start-limit"
                  ? "It has started as many runs as you allowed. Turn it on again to start a new count."
                  : source.reason === "source-limit"
                    ? "Octant could not see everything from this source. Narrow it, or review it and turn it on again."
                    : source.reason === "events-lost"
                      ? "Octant stopped before it recorded events it had seen, so they will not run. Review the source, then turn it on again."
                      : source.reason === "source-changed"
                        ? automation.trigger.integrationId === "gitlab"
                          ? "The GitLab account or repository changed. Check the Project and its connection before you turn it on again."
                          : "The source changed. Check its connection, and make a new automation for a different account or source."
                        : "The source is unavailable. Its place and allowance are kept."}
        </p>
      )}
      {source?.coverageGap ? (
        <p>
          Octant missed some events. Only the events it saw are known; unseen intermediate
          assignments and CI attempts cannot be reconstructed.
        </p>
      ) : null}
      {source?.pending.length ? (
        <ul>
          {source.pending.map((event) => (
            <li key={event.id}>{event.label}</li>
          ))}
        </ul>
      ) : null}
      {automation.lifecycle === "enabled" &&
      (source?.phase === "held" || source?.phase === "needs-rearm") ? (
        <OctantButton
          type="button"
          variant="default"
          onClick={() => {
            setReview(automation);
            setMessage(undefined);
          }}
        >
          Review and turn on again
        </OctantButton>
      ) : null}
      {deliveries === undefined ? null : (
        <PageSection ariaLabel="Delivery history" label="Recent deliveries">
          <AutomationWebhookDeliveries
            automationId={automation.id}
            load={deliveries}
            {...(props.format === undefined ? {} : { format: props.format })}
          />
        </PageSection>
      )}
      <OctantDialogPresence>
        {review !== undefined ? (
          <OctantDialog
            open
            onClose={() => {
              if (!busy) setReview(undefined);
            }}
            label="Review event input"
            labelledBy={titleId}
          >
            <OctantDialogHeader title="Review event input" titleId={titleId} />
            <p>{review?.taskPrompt}</p>
            <p>{review?.deliveryTarget.summary}</p>
            {review.trigger.kind === "integration-event" &&
            review.trigger.integrationId === "gitlab" ? (
              <p>
                Once it is on again it uses the Project’s current GitLab account and repository.
                Check both before you continue.
              </p>
            ) : null}
            {review === undefined ? null : (
              <p>{automationAuthoritySummary(review.authorityProfile)}</p>
            )}
            <p>
              Finish and review the threads it has started first. Turning it on again skips the
              events that wait, starts a new count of runs and starts nothing for what is already at
              the source.
            </p>
            {message === undefined && !stale ? null : (
              <OctantAlert tone="warning">
                {message ??
                  "The automation changed. Close this review and refresh its current state."}
              </OctantAlert>
            )}
            <OctantDialogFooter>
              <OctantButton
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setReview(undefined)}
              >
                Cancel
              </OctantButton>
              <OctantButton
                type="button"
                disabled={busy || stale || unconfirmed}
                onClick={() => void rearm()}
              >
                Turn on and skip the events that wait
              </OctantButton>
            </OctantDialogFooter>
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
    </section>
  );
}
