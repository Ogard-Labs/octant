import { createHash } from "node:crypto";
import { Schema } from "effect";
import {
  AutomationEventSourceCheckpoint,
  type AutomationRun,
  type AutomationIntegrationEvent,
  type AutomationEventSourceWindow,
  type AutomationIntegrationEventReceipt,
  type AutomationIntegrationEventTrigger,
  type UtcTimestamp,
} from "@octant/contracts";

const decode = Schema.decodeUnknownSync(AutomationEventSourceCheckpoint);

function dataDigest(data: string): string {
  return createHash("sha256").update(data, "utf8").digest("hex");
}

/**
 * A checkpoint as a look journals it. A pending event an earlier look already
 * journaled with the same data carries that data's digest and empty data, so a
 * webhook delivery of up to 120,000 characters is journaled once, not once a
 * look while it waits.
 */
export function journaledEventCheckpoint(
  checkpoint: AutomationEventSourceCheckpoint,
  previous: AutomationEventSourceCheckpoint | undefined,
): AutomationEventSourceCheckpoint {
  const earlier = new Map((previous?.pending ?? []).map((event) => [event.id, event]));
  return {
    ...checkpoint,
    pending: checkpoint.pending.map((event) => {
      if (event.dataDigest !== undefined || event.data === "") return event;
      return earlier.get(event.id)?.data === event.data
        ? { ...event, data: "", dataDigest: dataDigest(event.data) }
        : event;
    }),
  };
}

/**
 * The checkpoint a claimed run keeps: every pending event by its digest, since
 * the look's own journaled checkpoint already holds the data of those it first
 * records, and the run reads only the event it claimed.
 */
export function checkpointWithPendingDigests(
  checkpoint: AutomationEventSourceCheckpoint,
): AutomationEventSourceCheckpoint {
  return {
    ...checkpoint,
    pending: checkpoint.pending.map((event) =>
      event.dataDigest !== undefined || event.data === ""
        ? event
        : { ...event, data: "", dataDigest: dataDigest(event.data) },
    ),
  };
}

/**
 * A checkpoint as a window sees it: pending events by label, without their
 * data, which only the run that claims one reads.
 */
export function checkpointWithoutPendingData(
  checkpoint: AutomationEventSourceCheckpoint,
): AutomationEventSourceCheckpoint {
  return {
    ...checkpoint,
    pending: checkpoint.pending.map((event) => ({
      id: event.id,
      label: event.label,
      occurredAt: event.occurredAt,
      ...(event.url === undefined ? {} : { url: event.url }),
      data: "",
      routineOutput: event.routineOutput,
    })),
  };
}

/**
 * A run as a routine's detail and history send it: its event named, without
 * the data, which can reach 120,000 characters per run and which only the
 * run's own turn and the delivery detail read.
 */
export function runWithoutEventData(run: AutomationRun): AutomationRun {
  const receipt = (
    source: AutomationIntegrationEventReceipt,
  ): AutomationIntegrationEventReceipt => ({
    ...source,
    event: { ...source.event, data: "" },
    checkpoint: checkpointWithoutPendingData(source.checkpoint),
  });
  if (run.occurrence.kind === "integration-event")
    return { ...run, occurrence: { ...run.occurrence, source: receipt(run.occurrence.source) } };
  if (run.occurrence.kind === "manual" && run.occurrence.eventSource !== undefined)
    return {
      ...run,
      occurrence: { ...run.occurrence, eventSource: receipt(run.occurrence.eventSource) },
    };
  return run;
}

/**
 * A journaled checkpoint with each pending event's data taken back from the
 * look before it. Data no earlier look holds, or whose digest differs, is a
 * lost window: the event goes, and the routine waits for Review and re-arm,
 * whose baseline skips it at the source, so the reason says it was lost.
 */
export function restoredEventCheckpoint(
  checkpoint: AutomationEventSourceCheckpoint,
  previous: AutomationEventSourceCheckpoint | undefined,
): AutomationEventSourceCheckpoint {
  if (!checkpoint.pending.some((event) => event.dataDigest !== undefined)) return checkpoint;
  const earlier = new Map((previous?.pending ?? []).map((event) => [event.id, event]));
  let lost = false;
  const pending = checkpoint.pending.flatMap((event): ReadonlyArray<AutomationIntegrationEvent> => {
    if (event.dataDigest === undefined) return [event];
    const { dataDigest: digest, ...rest } = event;
    const data = earlier.get(event.id)?.data;
    if (data === undefined || dataDigest(data) !== digest) {
      lost = true;
      return [];
    }
    return [{ ...rest, data }];
  });
  return lost
    ? { ...checkpoint, pending, phase: "needs-rearm", reason: "events-lost", coverageGap: true }
    : { ...checkpoint, pending };
}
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
  /** See `IntegrationEventSource.readsBack`. */
  readonly readsBack?: boolean;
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
  const waitingIds = new Set(previous.pending.map((event) => event.id));
  // A waiting event is no new event while it waits, whether or not seen
  // also holds it.
  const fresh = input.events.filter(
    (event) => !seenBefore.has(event.id) && !waitingIds.has(event.id),
  );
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
  // A source that reads back to its previous window drops a row older than
  // that window, which a deleted newer item can pull back into view, so only
  // the ids it still shows need remembering, and a waiting event is held by
  // pending alone: seen stays within the 256-id window however many events
  // wait, and a long-lived routine never fills it.
  const readsBackWindow = input.readsBack === true && input.window !== undefined;
  const seen = [
    ...new Set([
      ...(input.semantics === "assignment-set"
        ? []
        : readsBackWindow
          ? previous.seen.filter((id) => currentWindow.has(id))
          : previous.seen),
      ...input.events.map((event) => event.id),
      ...keptHeld,
    ]),
  ];
  if (seen.length > 256) return checkpoint({ phase: "needs-rearm", reason: "source-limit" });
  // Once an event stops waiting (claimed, skipped over a gap, or left out
  // under edited filters), seen holds it while the window still shows it.
  const seenBeside = (waiting: ReadonlyArray<AutomationIntegrationEvent>) => {
    if (!readsBackWindow) return seen;
    const ids = new Set(waiting.map((event) => event.id));
    return [
      ...new Set([
        ...seen,
        ...previous.pending.map((event) => event.id).filter((id) => currentWindow.has(id)),
      ]),
    ].filter((id) => !ids.has(id));
  };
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
  // Thirty-two waiting events is the bound for a source that does not read
  // back, set before a waiting event's data was journaled once; a source that
  // reads back keeps every new event unless the person set a limit, as each
  // newly opened item is meant to start a run (maintainer decision, 2026-12-07).
  const pendingLimit = input.trigger.pendingLimit ?? (input.readsBack === true ? undefined : 32);
  if (pendingLimit !== undefined && pending.length > pendingLimit)
    return checkpoint({ phase: "needs-rearm", reason: "source-limit" });
  if (pending.some((event) => event.routineOutput))
    return checkpoint({
      seen: seenBeside(pending),
      pending,
      phase: "held",
      reason: "routine-output",
    });
  if (input.busy && fresh.length > 0)
    return checkpoint({ seen: seenBeside(pending), pending, phase: "held", reason: "busy-input" });
  let droppedIds: ReadonlyArray<string> = [];
  if (input.coverageGap) {
    if (input.missedRunPolicy === "skip") {
      return checkpoint(
        { seen: seenBeside([]), pending: [], phase: "watching" },
        pending.map((event) => event.id),
      );
    }
    droppedIds = pending.splice(0, Math.max(0, pending.length - 1)).map((event) => event.id);
  }
  if (
    input.trigger.automaticStartLimit !== undefined &&
    previous.automaticStarts >= input.trigger.automaticStartLimit
  )
    return checkpoint(
      { seen: seenBeside(pending), pending, phase: "needs-rearm", reason: "automatic-start-limit" },
      droppedIds,
    );
  const event = input.busy ? undefined : pending.shift();
  if (event === undefined)
    return checkpoint({ seen: seenBeside(pending), pending, phase: "watching" }, droppedIds);
  return {
    kind: "claim",
    receipt: {
      event,
      checkpoint: next({
        seen: seenBeside(pending),
        pending,
        phase: "watching",
        automaticStarts: previous.automaticStarts + 1,
      }),
    },
    acknowledgedEventIds: [...droppedIds, event.id],
  };
}
