import type {
  AutomationEventSourceCheckpoint,
  AutomationRun,
  AutomationWebhookDeliveryResult,
  UtcTimestamp,
} from "@octant/contracts";
import type { WebhookLeftOutReason } from "@octant/domain";
import { automationRunEventSource } from "./automationFileContext";
import type { AutomationUnstartedEvent } from "./automationProjection";

/** A row of the endpoint's log; `eventId` names its delivery as a routine's event. */
export interface WebhookDeliveryRow {
  readonly at: number;
  readonly outcome: string;
  readonly deliveryId?: string;
  readonly eventId?: string;
}

/** The events a routine's rules left out, each with the time of the look that did. */
export type WebhookLeftOutReasons = (
  events: ReadonlyArray<{ readonly id: string; readonly at: number }>,
) => Promise<ReadonlyMap<string, WebhookLeftOutReason>>;

/**
 * What came of each accepted delivery for one routine, by its place in the
 * log's rows (newest first). Read from what the host already keeps, and
 * nothing is stored. A row gets a reason only when that is certain, and no
 * result at all when the routine has not looked at its delivery.
 */
export async function webhookDeliveryResults(input: {
  readonly rows: ReadonlyArray<WebhookDeliveryRow>;
  readonly createdAt: UtcTimestamp;
  readonly runs: ReadonlyArray<AutomationRun>;
  readonly checkpoint: AutomationEventSourceCheckpoint | undefined;
  readonly unstarted: ReadonlyArray<AutomationUnstartedEvent>;
  readonly leftOutReasons: WebhookLeftOutReasons;
}): Promise<ReadonlyArray<AutomationWebhookDeliveryResult | undefined>> {
  const { checkpoint } = input;
  const runsAt = new Map<string, ReadonlyArray<number>>();
  for (const run of input.runs) {
    const id = automationRunEventSource(run)?.event.id;
    if (id !== undefined) runsAt.set(id, [...(runsAt.get(id) ?? []), Date.parse(run.createdAt)]);
  }
  const unstarted = new Map(input.unstarted.map((event) => [event.id, event]));
  const pending = new Set(checkpoint?.pending.map((event) => event.id));
  const window = new Set(checkpoint?.observedWindow);
  const seen = new Set(checkpoint?.seen);
  const stopped = checkpoint?.phase === "held" || checkpoint?.phase === "needs-rearm";
  const createdAt = Date.parse(input.createdAt);
  // A sender may send one id again once the seven days it is remembered for
  // are over. What came of it then says nothing about the later delivery, nor
  // the other way round.
  const nextAt = new Map<string, number>();
  const asked: { readonly index: number; readonly id: string; readonly at: number }[] = [];
  const results = input.rows.map((row, index): AutomationWebhookDeliveryResult | undefined => {
    const id = row.eventId;
    if (row.outcome !== "accepted" || id === undefined) return undefined;
    const next = nextAt.get(id);
    nextAt.set(id, row.at);
    const isOfRow = (at: number) => at >= row.at && (next === undefined || at < next);
    if (runsAt.get(id)?.some(isOfRow)) return "started";
    const newest = next === undefined;
    if (newest && pending.has(id)) return stopped ? "held" : "waiting";
    const event = unstarted.get(id);
    if (event !== undefined && isOfRow(Date.parse(event.at))) {
      if (event.why === "first-check") return "before-first-check";
      if (event.why === "rules" && newest) asked.push({ index, id, at: Date.parse(event.at) });
      return "left-out";
    }
    // It was there before the routine, whose first look has been.
    if (checkpoint?.baselineReady === true && row.at < createdAt) return "before-first-check";
    // The routine stopped on more than it could take, this one among them.
    if (newest && stopped && window.has(id) && !seen.has(id)) return "held";
    return undefined;
  });
  if (asked.length === 0) return results;
  const reasons = await input.leftOutReasons(asked.map(({ id, at }) => ({ id, at })));
  for (const { index, id } of asked) results[index] = reasons.get(id) ?? "left-out";
  return results;
}
