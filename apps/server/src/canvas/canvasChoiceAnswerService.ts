import {
  AggregateId,
  CANVAS_CHOICE_ANSWER_CLEARED,
  CANVAS_CHOICE_ANSWER_SET,
  CanvasChoiceAnswerCleared,
  CanvasChoiceAnswerSet,
  CorrelationId,
  EventActor,
  EventId,
  decodeCanvasActor,
  decodeCanvasChoiceAnswerEvent,
  decodeCanvasChoiceAnswersOutcome,
  decodeCanvasId,
  type CanvasActor,
  type CanvasChoiceAnswer,
  type CanvasChoiceAnswerEvent,
  type CanvasChoiceAnswerKeep,
  type CanvasChoiceAnswersOutcome,
  type CanvasChoiceAnswersReviseResult,
  type CanvasId,
  type EventEnvelope,
  type ReplicaChoiceAnswerChange,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  EMPTY_CANVAS_CHOICE_ANSWER_STATE,
  admitCanvasChoiceAnswersRevision,
  applyCanvasChoiceAnswerEvent,
  canvasChoiceAnswerWithoutKeeps,
  canvasChoiceKeepsCarriedOver,
  type CanvasChoiceAnswerState,
} from "@octant/domain";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";
import { ConcurrencyConflict, DuplicateEventIdentity } from "../persistence/journalErrors";
import type { CanvasProjection } from "./canvasProjection";
import type { CanvasAuthorizationContext, CanvasProjectRecord } from "./canvasService";

export const CANVAS_CHOICE_ANSWER_AGGREGATE_TYPE = "canvas-choice-answers";

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

/** Register the decision-form answer frames so they can be appended and replayed. */
export function registerCanvasChoiceAnswerEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(CANVAS_CHOICE_ANSWER_SET, 1, CanvasChoiceAnswerSet)
    .register(CANVAS_CHOICE_ANSWER_CLEARED, 1, CanvasChoiceAnswerCleared);
}

type JournalPort = Pick<Journal, "append" | "replayAggregateType">;

export interface CanvasChoiceAnswerServiceOptions {
  readonly journal: JournalPort;
  readonly projection: Pick<CanvasProjection, "getById">;
  readonly uuid: () => string;
  readonly actor: typeof EventActor.Type;
  readonly now: () => UtcTimestamp;
  /**
   * Told after a person's answer or clear is journaled here, so artifact sync
   * can carry it to their other computers. A change taken in from another
   * computer is not announced: it is already in the store.
   */
  readonly committed?: (canvasId: CanvasId, event: CanvasChoiceAnswerEvent) => void;
}

export interface CanvasChoiceAnswerServiceDependencies {
  readonly authorize: (
    entry: NonNullable<ReturnType<CanvasProjection["getById"]>>,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ) => boolean;
}

function eventFromEnvelope(envelope: EventEnvelope): CanvasChoiceAnswerEvent | undefined {
  const kind =
    envelope.eventName === CANVAS_CHOICE_ANSWER_SET
      ? "set"
      : envelope.eventName === CANVAS_CHOICE_ANSWER_CLEARED
        ? "cleared"
        : undefined;
  if (kind === undefined) return undefined;
  try {
    return decodeCanvasChoiceAnswerEvent({ kind, event: envelope.payload });
  } catch {
    // An undecodable frame is skipped rather than repaired into an answer the
    // policy never admitted; the journal stays authoritative.
    return undefined;
  }
}

/**
 * A person's answers to a Canvas decision form are journaled facts of one
 * `canvas-choice-answers` aggregate per Canvas, whose version is the answer
 * sequence. A change's `expectedSequence` is the version the window saw, so two
 * windows answering at once conflict on the journal instead of both being told
 * they won. The host names the author itself: no agent operation reaches this
 * service, and a request cannot name an actor. A batch of changes is one
 * journal append, so it lands whole or not at all.
 */
export class CanvasChoiceAnswerService {
  readonly #journal: JournalPort;
  readonly #projection: Pick<CanvasProjection, "getById">;
  readonly #uuid: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #person: CanvasActor;
  readonly #now: () => UtcTimestamp;
  readonly #authorize: CanvasChoiceAnswerServiceDependencies["authorize"];
  readonly #committed: CanvasChoiceAnswerServiceOptions["committed"];
  readonly #state = new Map<string, CanvasChoiceAnswerState>();
  #replayed = false;

  constructor(
    options: CanvasChoiceAnswerServiceOptions,
    dependencies: CanvasChoiceAnswerServiceDependencies,
  ) {
    this.#journal = options.journal;
    this.#projection = options.projection;
    this.#uuid = options.uuid;
    this.#actor = decodeActor(options.actor);
    this.#person = decodeCanvasActor({ kind: "local-user", actorId: this.#actor.actorId });
    this.#now = options.now;
    this.#authorize = dependencies.authorize;
    this.#committed = options.committed;
  }

  /** The saved answers a workspace may read. An unauthorized read carries none. */
  answers(
    canvasId: CanvasId,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): CanvasChoiceAnswersOutcome {
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return decodeCanvasChoiceAnswersOutcome({
        kind: "unavailable",
        canvasId,
        reason: "Artifact is unavailable. Reopen it from the Project.",
      });
    }
    if (!this.#authorize(entry, context, project)) {
      return decodeCanvasChoiceAnswersOutcome({ kind: "unauthorized", canvasId });
    }
    const state = this.#stateFor(canvasId);
    return decodeCanvasChoiceAnswersOutcome({
      kind: "ready",
      canvasId,
      sequence: state.sequence,
      answers: state.answers,
    });
  }

  /**
   * The answers for the Canvas tool's `read`. It does not pass through
   * `authorize`: the tool has already read the Canvas under the thread's own
   * scope, and only the Canvas's owning thread is handed these.
   */
  answersForAgent(canvasId: CanvasId): ReadonlyArray<CanvasChoiceAnswer> {
    return this.#stateFor(canvasId).answers;
  }

  /**
   * What the saved answer to one question pinned for one chosen option, for
   * a caller that has already read the Canvas under the person's authority.
   * Nothing when the option is not chosen now or nothing was pinned for it.
   */
  pinnedKeep(
    canvasId: CanvasId,
    chosen: {
      readonly blockId: string;
      readonly questionId: string;
      readonly optionId: string;
      readonly keep: CanvasChoiceAnswerKeep["keep"];
    },
  ): CanvasChoiceAnswerKeep | undefined {
    const answer = this.#stateFor(canvasId).answers.find(
      (entry) => String(entry.blockId) === chosen.blockId && entry.questionId === chosen.questionId,
    );
    if (answer === undefined || !answer.selectedOptionIds.includes(chosen.optionId)) {
      return undefined;
    }
    return answer.keeps?.find(
      (entry) => entry.optionId === chosen.optionId && entry.keep === chosen.keep,
    );
  }

  /** Admit and journal a person's changes to a form's answers. */
  revise(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): CanvasChoiceAnswersReviseResult {
    let canvasId: CanvasId;
    try {
      canvasId = decodeCanvasId((requestInput as { canvasId?: unknown } | null)?.canvasId);
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Artifact answers change is malformed.",
      };
    }
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return {
        kind: "denied",
        denialCode: "unavailable",
        message: "Artifact is unavailable. Reopen it from the Project.",
      };
    }
    if (!this.#authorize(entry, context, project)) {
      return {
        kind: "denied",
        denialCode: "unauthorized",
        message: "Artifact answers are not authorized in this workspace.",
      };
    }
    const state = this.#stateFor(canvasId);
    // A chosen option is pinned to the version its Canvas stands at now, and
    // only a Canvas of this form's own thread is pinned at all.
    const threadId = String(entry.currentVersion.definition.provenance.threadId);
    const admitted = admitCanvasChoiceAnswersRevision(
      requestInput,
      entry.currentVersion.definition,
      state,
      this.#person,
      this.#now(),
      (candidateId) => {
        const candidate = this.#projection.getById(candidateId);
        return candidate !== undefined &&
          String(candidate.currentVersion.definition.provenance.threadId) === threadId
          ? candidate.currentVersion.versionId
          : undefined;
      },
    );
    if (admitted.kind === "rejected") {
      return { kind: "denied", denialCode: admitted.code, message: admitted.message };
    }
    try {
      this.#journal.append({
        aggregate: {
          aggregateType: CANVAS_CHOICE_ANSWER_AGGREGATE_TYPE,
          aggregateId: decodeAggregateId(String(canvasId)),
        },
        expectedVersion: state.sequence,
        events: admitted.events.map((event) => ({
          eventId: decodeEventId(this.#uuid()),
          eventName: event.kind === "set" ? CANVAS_CHOICE_ANSWER_SET : CANVAS_CHOICE_ANSWER_CLEARED,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: this.#actor,
          occurredAt: event.kind === "set" ? event.event.answer.answeredAt : event.event.clearedAt,
          payload: event.event,
        })),
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict || error instanceof DuplicateEventIdentity) {
        return {
          kind: "denied",
          denialCode: "stale-version",
          message: "The answers changed on the host; reload and try again.",
        };
      }
      throw error;
    }
    const next = admitted.events.reduce(applyCanvasChoiceAnswerEvent, state);
    this.#state.set(String(canvasId), next);
    for (const event of admitted.events) {
      try {
        this.#committed?.(canvasId, event);
      } catch {
        // The answer is journaled here; carrying it elsewhere cannot unwind it.
      }
    }
    return { kind: "accepted", canvasId, sequence: next.sequence };
  }

  /**
   * Take in a decision-form answer or clear another of this person's computers
   * wrote, as artifact sync verified and reconciled it. It is idempotent: an
   * identical saved answer, or clearing a question that already has no answer,
   * changes nothing. An answer whose question fingerprint no longer matches
   * the Canvas head is still kept so the form and agent read it as stale. It
   * does not announce `committed` (already in the store) and does not pass
   * through `authorize` (no workspace asked for it; reads still do).
   */
  adoptReplicaChange(input: {
    readonly canvasId: CanvasId;
    readonly change: ReplicaChoiceAnswerChange;
  }): "applied" | "unchanged" {
    const state = this.#stateFor(input.canvasId);
    const event = replicaChoiceAnswerEvent(input, state);
    if (event === undefined) return "unchanged";
    this.#journal.append({
      aggregate: {
        aggregateType: CANVAS_CHOICE_ANSWER_AGGREGATE_TYPE,
        aggregateId: decodeAggregateId(String(input.canvasId)),
      },
      expectedVersion: state.sequence,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: event.kind === "set" ? CANVAS_CHOICE_ANSWER_SET : CANVAS_CHOICE_ANSWER_CLEARED,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: this.#actor,
          occurredAt: event.kind === "set" ? event.event.answer.answeredAt : event.event.clearedAt,
          payload: event.event,
        },
      ],
    });
    this.#state.set(String(input.canvasId), applyCanvasChoiceAnswerEvent(state, event));
    return "applied";
  }

  #stateFor(canvasId: CanvasId): CanvasChoiceAnswerState {
    if (!this.#replayed) this.#replay();
    return this.#state.get(String(canvasId)) ?? EMPTY_CANVAS_CHOICE_ANSWER_STATE;
  }

  #replay(): void {
    this.#replayed = true;
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      CANVAS_CHOICE_ANSWER_AGGREGATE_TYPE,
    ])) {
      const event = eventFromEnvelope(envelope);
      if (event === undefined) continue;
      const key = String(event.event.canvasId);
      this.#state.set(
        key,
        applyCanvasChoiceAnswerEvent(
          this.#state.get(key) ?? EMPTY_CANVAS_CHOICE_ANSWER_STATE,
          event,
        ),
      );
    }
  }
}

function replicaChoiceAnswerEvent(
  input: { readonly canvasId: CanvasId; readonly change: ReplicaChoiceAnswerChange },
  state: CanvasChoiceAnswerState,
): CanvasChoiceAnswerEvent | undefined {
  const sequence = state.sequence + 1;
  if (input.change.kind === "clear") {
    const { blockId, questionId, clearedBy, clearedAt } = input.change;
    const held = state.answers.find(
      (entry) => String(entry.blockId) === String(blockId) && entry.questionId === questionId,
    );
    if (held === undefined) return undefined;
    return decodeCanvasChoiceAnswerEvent({
      kind: "cleared",
      event: { canvasId: input.canvasId, blockId, questionId, clearedBy, clearedAt, sequence },
    });
  }
  // Keeps are pinned by the host that admitted the answer, to versions on
  // that computer, so none are taken in. A choice that arrives unchanged, the
  // same options under the same reading of the question, keeps the pin made
  // here, as a local write of the same choice does.
  const taken = canvasChoiceAnswerWithoutKeeps(input.change.answer);
  const held = state.answers.find(
    (entry) =>
      String(entry.blockId) === String(taken.blockId) && entry.questionId === taken.questionId,
  );
  if (held !== undefined && sameSavedAnswer(held, taken)) return undefined;
  const keeps = canvasChoiceKeepsCarriedOver(held, taken);
  const answer = keeps.length === 0 ? taken : { ...taken, keeps };
  return decodeCanvasChoiceAnswerEvent({
    kind: "set",
    event: { canvasId: input.canvasId, answer, sequence },
  });
}

function sameSavedAnswer(left: CanvasChoiceAnswer, right: CanvasChoiceAnswer): boolean {
  return (
    String(left.blockId) === String(right.blockId) &&
    left.questionId === right.questionId &&
    left.questionFingerprint === right.questionFingerprint &&
    left.selectedOptionIds.length === right.selectedOptionIds.length &&
    left.selectedOptionIds.every((id, index) => id === right.selectedOptionIds[index]) &&
    (left.selectedLabels?.length ?? 0) === (right.selectedLabels?.length ?? 0) &&
    (left.selectedLabels ?? []).every((label, index) => label === right.selectedLabels?.[index]) &&
    left.customAnswer === right.customAnswer &&
    left.note === right.note &&
    left.acceptedRecommendation === right.acceptedRecommendation &&
    left.author.kind === right.author.kind &&
    String(left.author.actorId) === String(right.author.actorId) &&
    left.answeredAt === right.answeredAt
  );
}
