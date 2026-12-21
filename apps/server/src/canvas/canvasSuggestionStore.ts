import {
  AggregateId,
  CorrelationId,
  EventActor,
  EventId,
  type CanvasId,
  type EventEnvelope,
} from "@octant/contracts";
import {
  CANVAS_SUGGESTION_DECIDED,
  CANVAS_SUGGESTION_PROPOSED,
  CanvasSuggestionDecided,
  CanvasSuggestionProposed,
  decodeCanvasSuggestionEvent,
  type CanvasSuggestion,
  type CanvasSuggestionDecided as CanvasSuggestionDecidedPayload,
  type CanvasSuggestionEvent,
  type CanvasSuggestionId,
} from "@octant/contracts/canvas-suggestion";
import {
  EMPTY_CANVAS_SUGGESTION_STATE,
  applyCanvasSuggestionEvent,
  type CanvasSuggestionState,
} from "@octant/domain";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";

/**
 * One aggregate per Canvas holds its suggestions. Nothing that reads the
 * Canvas's own aggregate (projections, shares, exports, artifact sync) reads
 * this one, so a suggestion reaches no one but the person reviewing it.
 */
export const CANVAS_SUGGESTION_AGGREGATE_TYPE = "canvas-suggestions";

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

/** Register the suggestion journal frames so they can be appended and replayed. */
export function registerCanvasSuggestionEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(CANVAS_SUGGESTION_PROPOSED, 1, CanvasSuggestionProposed)
    .register(CANVAS_SUGGESTION_DECIDED, 1, CanvasSuggestionDecided);
}

type JournalPort = Pick<Journal, "append" | "replayAggregateType"> &
  Partial<Pick<Journal, "transaction">>;

export interface CanvasSuggestionStoreOptions {
  readonly journal: JournalPort;
  readonly uuid: () => string;
  /** Who the journal names for a frame no paired device asked for. */
  readonly actor: typeof EventActor.Type;
}

/** A decision that writes a version needs both in one transaction, which this journal cannot give. */
export class CanvasSuggestionStoreUnavailable extends Error {
  override readonly name = "CanvasSuggestionStoreUnavailable";
}

function eventFromEnvelope(envelope: EventEnvelope): CanvasSuggestionEvent | undefined {
  const kind =
    envelope.eventName === CANVAS_SUGGESTION_PROPOSED
      ? "proposed"
      : envelope.eventName === CANVAS_SUGGESTION_DECIDED
        ? "decided"
        : undefined;
  if (kind === undefined) return undefined;
  try {
    return decodeCanvasSuggestionEvent({ kind, event: envelope.payload });
  } catch {
    // An undecodable frame is skipped rather than repaired into a suggestion
    // the host never admitted; the journal stays authoritative.
    return undefined;
  }
}

/**
 * The journal of each Canvas's suggestions and the state it rebuilds, by the
 * same pure reducer replay uses. Appends name the aggregate version the
 * caller read, so two writers conflict on the journal instead of both being
 * told they won; the cached state moves only after a commit.
 */
export class CanvasSuggestionStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #state = new Map<string, CanvasSuggestionState>();
  #replayed = false;

  constructor(options: CanvasSuggestionStoreOptions) {
    this.#journal = options.journal;
    this.#uuid = options.uuid;
    this.#actor = decodeActor(options.actor);
  }

  state(canvasId: CanvasId): CanvasSuggestionState {
    if (!this.#replayed) this.#replay();
    return this.#state.get(String(canvasId)) ?? EMPTY_CANVAS_SUGGESTION_STATE;
  }

  /**
   * Journal the agent's suggestion against the state the caller read. It
   * replaces whatever suggestion was pending; one with no changes only takes
   * that one back.
   */
  propose(input: {
    readonly canvasId: CanvasId;
    readonly state: CanvasSuggestionState;
    readonly suggestion: CanvasSuggestion;
    readonly replaces?: CanvasSuggestionId;
    readonly actor?: typeof EventActor.Type;
  }): CanvasSuggestionState {
    const event = decodeCanvasSuggestionEvent({
      kind: "proposed",
      event: {
        canvasId: input.canvasId,
        sequence: input.state.sequence + 1,
        suggestion: input.suggestion,
        ...(input.replaces === undefined ? {} : { replaces: input.replaces }),
      },
    });
    this.#append(input.canvasId, input.state, event, input.actor);
    return this.#settle(input.canvasId, input.state, event);
  }

  /**
   * Journal the person's decision. When it closes the suggestion with changes
   * accepted, `alongside` appends their version, and both commit or neither.
   */
  decide(input: {
    readonly canvasId: CanvasId;
    readonly state: CanvasSuggestionState;
    readonly decided: Omit<CanvasSuggestionDecidedPayload, "sequence">;
    readonly actor?: typeof EventActor.Type;
    readonly alongside?: () => void;
  }): CanvasSuggestionState {
    const event = decodeCanvasSuggestionEvent({
      kind: "decided",
      event: { ...input.decided, sequence: input.state.sequence + 1 },
    });
    const alongside = input.alongside;
    if (alongside === undefined) {
      this.#append(input.canvasId, input.state, event, input.actor);
    } else {
      const transaction = this.#journal.transaction?.bind(this.#journal);
      if (transaction === undefined) {
        throw new CanvasSuggestionStoreUnavailable(
          "This computer cannot write a suggestion's version and its decision together.",
        );
      }
      transaction(() => {
        alongside();
        this.#append(input.canvasId, input.state, event, input.actor);
      });
    }
    return this.#settle(input.canvasId, input.state, event);
  }

  #settle(
    canvasId: CanvasId,
    state: CanvasSuggestionState,
    event: CanvasSuggestionEvent,
  ): CanvasSuggestionState {
    const next = applyCanvasSuggestionEvent(state, event);
    this.#state.set(String(canvasId), next);
    return next;
  }

  #append(
    canvasId: CanvasId,
    state: CanvasSuggestionState,
    event: CanvasSuggestionEvent,
    actor: typeof EventActor.Type | undefined,
  ): void {
    this.#journal.append({
      aggregate: {
        aggregateType: CANVAS_SUGGESTION_AGGREGATE_TYPE,
        aggregateId: decodeAggregateId(String(canvasId)),
      },
      expectedVersion: state.sequence,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName:
            event.kind === "proposed" ? CANVAS_SUGGESTION_PROPOSED : CANVAS_SUGGESTION_DECIDED,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: actor ?? this.#actor,
          occurredAt:
            event.kind === "proposed" ? event.event.suggestion.proposedAt : event.event.decidedAt,
          payload: event.event,
        },
      ],
    });
  }

  #replay(): void {
    this.#replayed = true;
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      CANVAS_SUGGESTION_AGGREGATE_TYPE,
    ])) {
      const event = eventFromEnvelope(envelope);
      if (event === undefined) continue;
      const key = String(event.event.canvasId);
      this.#state.set(
        key,
        applyCanvasSuggestionEvent(this.#state.get(key) ?? EMPTY_CANVAS_SUGGESTION_STATE, event),
      );
    }
  }
}
