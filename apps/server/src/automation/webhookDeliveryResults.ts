import type {
  AutomationEventSourceCheckpoint,
  AutomationLifecycle,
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
 * How far a run that carries an event got. One that waits for its turn, or for
 * the person's confirmation, has started nothing yet, and one cancelled before
 * it was sent off never will.
 */
export function webhookRunResult(run: AutomationRun): "started" | "waiting" | "left-out" {
  if (run.lifecycle === "queued" || run.lifecycle === "awaiting-confirmation") return "waiting";
  return run.lifecycle === "cancelled" && run.dispatchIntent === undefined ? "left-out" : "started";
}

/**
 * What came of each accepted delivery for one routine, by its place in the
 * log's rows (newest first). Read from what the host already keeps, and
 * nothing is stored. A row gets a reason only when that is certain, and no
 * result at all when the routine has not judged its delivery: it has not
 * looked since, holds it back while its folding is open, or stopped on more
 * than it lets wait.
 */
export async function webhookDeliveryResults(input: {
  readonly rows: ReadonlyArray<WebhookDeliveryRow>;
  readonly createdAt: UtcTimestamp;
  readonly lifecycle: AutomationLifecycle;
  readonly runs: ReadonlyArray<AutomationRun>;
  readonly checkpoint: AutomationEventSourceCheckpoint | undefined;
  readonly unstarted: ReadonlyArray<AutomationUnstartedEvent>;
  readonly leftOutReasons: WebhookLeftOutReasons;
}): Promise<ReadonlyArray<AutomationWebhookDeliveryResult | undefined>> {
  const { checkpoint } = input;
  const runsOf = new Map<string, ReadonlyArray<AutomationRun>>();
  for (const run of input.runs) {
    const id = automationRunEventSource(run)?.event.id;
    if (id !== undefined) runsOf.set(id, [...(runsOf.get(id) ?? []), run]);
  }
  const unstarted = new Map(input.unstarted.map((event) => [event.id, event]));
  const pending = new Set(checkpoint?.pending.map((event) => event.id));
  const stopped = checkpoint?.phase === "held" || checkpoint?.phase === "needs-rearm";
  // An archived routine never looks again and takes no confirmation, so what
  // waits there starts nothing.
  const archived = input.lifecycle === "archived";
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
    const runs = (runsOf.get(id) ?? []).filter((run) => isOfRow(Date.parse(run.createdAt)));
    if (runs.length > 0) {
      const came = new Set(runs.map(webhookRunResult));
      if (came.has("started")) return "started";
      const confirmable = !archived || runs.some((run) => run.lifecycle === "queued");
      return came.has("waiting") && confirmable ? "waiting" : "left-out";
    }
    const newest = next === undefined;
    if (newest && pending.has(id)) return archived ? "left-out" : stopped ? "held" : "waiting";
    const event = unstarted.get(id);
    if (event !== undefined && isOfRow(Date.parse(event.at))) {
      if (event.why === "first-check") return "before-first-check";
      if (event.why === "rules" && newest) asked.push({ index, id, at: Date.parse(event.at) });
      return "left-out";
    }
    // It was there before the routine, whose first look has been.
    if (checkpoint?.baselineReady === true && row.at < createdAt) return "before-first-check";
    return undefined;
  });
  if (asked.length === 0) return results;
  const reasons = await input.leftOutReasons(asked.map(({ id, at }) => ({ id, at })));
  for (const { index, id } of asked) results[index] = reasons.get(id) ?? "left-out";
  return results;
}
