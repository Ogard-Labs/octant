import { Schema } from "effect";
import {
  AutomationEventSourceCheckpoint,
  type AutomationIntegrationEvent,
  type AutomationEventSourceWindow,
  type AutomationIntegrationEventReceipt,
  type AutomationIntegrationEventTrigger,
  type UtcTimestamp,
} from "@octant/contracts";

const decode = Schema.decodeUnknownSync(AutomationEventSourceCheckpoint);
export function initialAutomationEventCheckpoint(
  identity: string,
  at: UtcTimestamp,
): AutomationEventSourceCheckpoint {
  return decode({
    sourceIdentity: identity,
    observationRevision: 0,
    automaticStarts: 0,
    baselineReady: false,
    seen: [],
    pending: [],
    observedAt: at,
    phase: "arming",
    coverageGap: false,
  });
}
export type AutomationEventObservation =
  | {
      readonly kind: "checkpoint";
      readonly checkpoint: AutomationEventSourceCheckpoint;
      /** Event ids finished on this look (baselined or dropped by missed-run policy). */
      readonly acknowledgedEventIds?: ReadonlyArray<string>;
    }
  | {
      readonly kind: "claim";
      readonly receipt: AutomationIntegrationEventReceipt;
      /** Event ids finished on this look (the claimed event plus any dropped by missed-run policy). */
      readonly acknowledgedEventIds?: ReadonlyArray<string>;
    };

/** A complete bounded observation describes surviving events, never unseen history or its author. */
export function reconcileAutomationEventObservation(input: {
  readonly previous: AutomationEventSourceCheckpoint;
  readonly trigger: AutomationIntegrationEventTrigger;
  readonly events: ReadonlyArray<AutomationIntegrationEvent>;
  readonly window?: AutomationEventSourceWindow;
  /** Ids the source holds back for now; see `IntegrationEventSource.read`. */
  readonly held?: ReadonlyArray<string>;
  readonly semantics: "assignment-set" | "append";
  /** See `IntegrationEventSource.judgesWaitingAgain`. */
  readonly judgesWaitingAgain?: boolean;
  readonly observedAt: UtcTimestamp;
  readonly coverageGap: boolean;
  readonly missedRunPolicy: "skip" | "run-once";
  readonly busy: boolean;
}): AutomationEventObservation {
  const { previous } = input;
  const next = (updates: Partial<AutomationEventSourceCheckpoint>) => {
    const { reason: _reason, ...clean } = previous;
    return decode({
      ...(updates.phase === "watching" ? clean : previous),
      ...updates,
      observationRevision: previous.observationRevision + 1,
      observedAt: input.observedAt,
      ...(input.window === undefined ? {} : { observedWindow: input.window.ids }),
      coverageGap: previous.coverageGap || input.coverageGap,
    });
  };
  const checkpoint = (
    updates: Partial<AutomationEventSourceCheckpoint>,
    acknowledgedEventIds?: ReadonlyArray<string>,
  ): AutomationEventObservation => ({
    kind: "checkpoint",
    checkpoint: next(updates),
    ...(acknowledgedEventIds === undefined || acknowledgedEventIds.length === 0
      ? {}
      : { acknowledgedEventIds }),
  });
  if (previous.phase === "held" || previous.phase === "needs-rearm") return checkpoint({});
  if (
    input.events.length > 256 ||
    new Set(input.events.map((event) => event.id)).size !== input.events.length
  )
    return checkpoint({ phase: "needs-rearm", reason: "source-limit" });
  const seenBefore = new Set(previous.seen);
  const fresh = input.events.filter((event) => !seenBefore.has(event.id));
  const windowIds = input.window?.ids ?? input.events.map((event) => event.id);
  const previousWindow = new Set(previous.observedWindow ?? previous.seen);
  const currentWindow = new Set(windowIds);
  if (input.window !== undefined && input.events.some((event) => !currentWindow.has(event.id)))
    return checkpoint({ phase: "needs-rearm", reason: "source-limit" });
  if (
    input.semantics === "append" &&
    previous.baselineReady &&
    (input.window?.atLimit ?? input.events.length >= 100) &&
    windowIds.length > 0 &&
    windowIds.every((id) => !previousWindow.has(id))
  )
    return checkpoint({ phase: "needs-rearm", reason: "source-limit" });
  // An event the source held back at the first look was already there, so it
  // stays seen while it is held and is no new event once it is shown.
  const keptHeld = (input.held ?? []).filter((id) => !previous.baselineReady || seenBefore.has(id));
  const seen = [
    ...new Set([
      ...(input.semantics === "assignment-set" ? [] : previous.seen),
      ...input.events.map((event) => event.id),
      ...keptHeld,
    ]),
  ];
  if (seen.length > 256) return checkpoint({ phase: "needs-rearm", reason: "source-limit" });
  if (!previous.baselineReady) {
    return checkpoint(
      { baselineReady: true, seen, phase: "watching" },
      input.events.map((event) => event.id),
    );
  }
  // For a source that says so, a waiting event it still covers but no longer
  // offers was left out under the routine's current filters (an edit since it
  // was recorded), so it starts no run; the source frees it with the rest of
  // what it left out. Any other source keeps every waiting event.
  const offered = new Set(input.events.map((event) => event.id));
  const stillOffered = previous.pending.filter(
    (event) =>
      input.judgesWaitingAgain !== true ||
      input.window === undefined ||
      !currentWindow.has(event.id) ||
      offered.has(event.id),
  );
  const pending = [...stillOffered, ...fresh].sort(
    (a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id),
  );
  if (pending.length > 32) return checkpoint({ phase: "needs-rearm", reason: "source-limit" });
  if (pending.some((event) => event.routineOutput))
    return checkpoint({ seen, pending, phase: "held", reason: "routine-output" });
  if (input.busy && fresh.length > 0)
    return checkpoint({ seen, pending, phase: "held", reason: "busy-input" });
  let droppedIds: ReadonlyArray<string> = [];
  if (input.coverageGap) {
    if (input.missedRunPolicy === "skip") {
      return checkpoint(
        { seen, pending: [], phase: "watching" },
        pending.map((event) => event.id),
      );
    }
    droppedIds = pending.splice(0, Math.max(0, pending.length - 1)).map((event) => event.id);
  }
  if (previous.automaticStarts >= input.trigger.automaticStartLimit)
    return checkpoint(
      { seen, pending, phase: "needs-rearm", reason: "automatic-start-limit" },
      droppedIds,
    );
  const event = input.busy ? undefined : pending.shift();
  if (event === undefined) return checkpoint({ seen, pending, phase: "watching" }, droppedIds);
  return {
    kind: "claim",
    receipt: {
      event,
      checkpoint: next({
        seen,
        pending,
        phase: "watching",
        automaticStarts: previous.automaticStarts + 1,
      }),
    },
    acknowledgedEventIds: [...droppedIds, event.id],
  };
}
