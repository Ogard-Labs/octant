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
  CANVAS_SUGGESTION_REBASED,
  CanvasSuggestionDecided,
  CanvasSuggestionProposed,
  CanvasSuggestionRebased,
  decodeCanvasSuggestionEvent,
  type CanvasSuggestion,
  type CanvasSuggestionDecided as CanvasSuggestionDecidedPayload,
  type CanvasSuggestionEvent,
  type CanvasSuggestionId,
  type CanvasSuggestionRebased as CanvasSuggestionRebasedPayload,
} from "@octant/contracts/canvas-suggestion";
import type { UtcTimestamp } from "@octant/contracts/events";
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

const EVENT_NAMES = {
  proposed: CANVAS_SUGGESTION_PROPOSED,
  decided: CANVAS_SUGGESTION_DECIDED,
  rebased: CANVAS_SUGGESTION_REBASED,
} as const satisfies Record<CanvasSuggestionEvent["kind"], string>;

function occurredAtOf(event: CanvasSuggestionEvent): UtcTimestamp {
  switch (event.kind) {
    case "proposed":
      return event.event.suggestion.proposedAt;
    case "decided":
      return event.event.decidedAt;
    case "rebased":
      return event.event.rebasedAt;
  }
}

/** Register the suggestion journal frames so they can be appended and replayed. */
export function registerCanvasSuggestionEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(CANVAS_SUGGESTION_PROPOSED, 1, CanvasSuggestionProposed)
    .register(CANVAS_SUGGESTION_DECIDED, 1, CanvasSuggestionDecided)
    .register(CANVAS_SUGGESTION_REBASED, 1, CanvasSuggestionRebased);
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
  const kind = (Object.keys(EVENT_NAMES) as Array<CanvasSuggestionEvent["kind"]>).find(
    (candidate) => EVENT_NAMES[candidate] === envelope.eventName,
  );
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

  /**
   * Move the waiting suggestion onto the version the person's change of the
   * setting makes, journaled with that version by `alongside`. Without a
   * journal that writes both together, the version is written alone and the
   * suggestion is left stale, as any other version leaves it.
   */
  rebase(input: {
    readonly canvasId: CanvasId;
    readonly state: CanvasSuggestionState;
    readonly rebased: Omit<CanvasSuggestionRebasedPayload, "sequence">;
    readonly actor?: typeof EventActor.Type;
    readonly alongside: () => void;
  }): CanvasSuggestionState {
    const transaction = this.#journal.transaction?.bind(this.#journal);
    if (transaction === undefined) {
      input.alongside();
      return input.state;
    }
    const event = decodeCanvasSuggestionEvent({
      kind: "rebased",
      event: { ...input.rebased, sequence: input.state.sequence + 1 },
    });
    transaction(() => {
      input.alongside();
      this.#append(input.canvasId, input.state, event, input.actor);
    });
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
          eventName: EVENT_NAMES[event.kind],
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: actor ?? this.#actor,
          occurredAt: occurredAtOf(event),
          payload: event.event,
        },
      ],
    });
  }

  /**
   * Drop what is held for erased Canvases, so a read after the erase finds no
   * suggestion and the journal's purge is not undone from memory.
   */
  forget(canvasIds: ReadonlyArray<string>): void {
    for (const canvasId of canvasIds) this.#state.delete(canvasId);
  }

  #replay(): void {
    this.#replayed = true;
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      CANVAS_SUGGESTION_AGGREGATE_TYPE,
    ])) {
      // The journal's own aggregate and version place each frame, so a frame
      // this host cannot read still keeps the sequence in step with the
      // journal and the next append does not conflict forever.
      const key = String(envelope.aggregateId);
      const current = this.#state.get(key) ?? EMPTY_CANVAS_SUGGESTION_STATE;
      const version = envelope.aggregateVersion;
      const event = eventFromEnvelope(envelope);
      if (
        event !== undefined &&
        String(event.event.canvasId) === key &&
        event.event.sequence === version
      ) {
        this.#state.set(key, applyCanvasSuggestionEvent(current, event));
        continue;
      }
      // What an unreadable frame did to the waiting suggestion cannot be
      // known, so none waits: nothing is accepted on a state the host cannot
      // read, and the agent can suggest again.
      if (version > current.sequence) this.#state.set(key, { sequence: version });
    }
  }
}
