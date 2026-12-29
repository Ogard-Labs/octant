import { useEffect, useState } from "react";
import {
  AUTOMATION_WEBHOOK_ENDPOINT_FILTER,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  type AutomationId,
  type AutomationTrigger,
} from "@octant/contracts";
import type { RoutineScheduleFormState } from "@octant/domain/routine-schedule-form";
import {
  webhookFieldsSeen,
  type WebhookFieldSuggestion,
} from "@octant/domain/webhook-condition-form";
import type { LoadWebhookDeliveries } from "./AutomationWebhookDeliveries";

/** Enough to hold the kinds of event a sender mixes, in few reads. */
const DELIVERIES_READ = 3;

const NONE: ReadonlyArray<WebhookFieldSuggestion> = [];

/**
 * The fields the routine's newest deliveries held, for its conditions to
 * suggest. A new routine has none, and one whose endpoint the person changed
 * reads another sender's. Suggestions only: a read that fails says nothing.
 */
export function useWebhookFieldsSeen(input: {
  readonly automation:
    | { readonly id: AutomationId; readonly trigger: AutomationTrigger }
    | undefined;
  readonly form: RoutineScheduleFormState;
  readonly load: LoadWebhookDeliveries | undefined;
}): ReadonlyArray<WebhookFieldSuggestion> {
  const { automation, form, load } = input;
  const stored = automation?.trigger;
  const reads =
    stored?.kind === "integration-event" &&
    stored.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID &&
    form.kind === "integration-event" &&
    form.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID &&
    form.eventFilters[AUTOMATION_WEBHOOK_ENDPOINT_FILTER] ===
      stored.filters[AUTOMATION_WEBHOOK_ENDPOINT_FILTER];
  const automationId = reads ? automation?.id : undefined;
  const [seen, setSeen] = useState(NONE);
  useEffect(() => {
    setSeen(NONE);
    if (automationId === undefined || load === undefined) return undefined;
    const controller = new AbortController();
    const read = async () => {
      const log = await load(automationId, undefined, controller.signal);
      if (log.kind !== "automation-webhook-deliveries") return;
      const newest = log.deliveries
        .flatMap(({ deliveryId }) => (deliveryId === undefined ? [] : [deliveryId]))
        .slice(0, DELIVERIES_READ);
      const answers = await Promise.allSettled(
        newest.map((deliveryId) => load(automationId, deliveryId, controller.signal)),
      );
      if (controller.signal.aborted) return;
      setSeen(
        webhookFieldsSeen(
          answers.flatMap((answer) => {
            if (answer.status !== "fulfilled") return [];
            if (answer.value.kind !== "automation-webhook-delivery") return [];
            const { body, contentType, headers, query } = answer.value.request;
            return [
              {
                headers,
                query,
                ...(body === undefined ? {} : { body }),
                ...(contentType === undefined ? {} : { contentType }),
              },
            ];
          }),
        ),
      );
    };
    read().catch(() => undefined);
    return () => controller.abort();
  }, [automationId, load]);
  return seen;
}
