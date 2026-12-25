import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventId,
  type EventActor,
} from "@octant/contracts";
import {
  EMPTY_REVIEW_FLOWS_DOCUMENT,
  REVIEW_FLOWS_AGGREGATE_TYPE,
  REVIEW_FLOWS_CHANGED,
  ReviewFlowsChanged,
  decodeReviewFlowsChanged,
  type ChangeReviewFlows,
  type ReviewFlowsDocument,
  type ReviewFlowsRefusal,
  type ReviewFlowsResult,
  type ReviewFlowsView,
} from "@octant/contracts/review-flows";
import { builtInModelRoleName, type ModelRoleNames } from "@octant/domain/model-role-names";
import { checkReviewFlowsSave } from "@octant/domain/review-flows-policy";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

/** The one review flows record on this host. */
const REVIEW_FLOWS_AGGREGATE_ID = "00000000-0000-4000-8000-0000000000e7";

type JournalPort = Pick<Journal, "append" | "replayAggregateType">;

export function registerReviewFlowsEvents(registry: EventRegistry): EventRegistry {
  return registry.register(REVIEW_FLOWS_CHANGED, 1, ReviewFlowsChanged);
}

/** Who asks for a change, as the route resolved it from the authenticated principal. */
export interface ReviewFlowsAuthor {
  /** What the change is journaled as. */
  readonly actor: EventActor;
  /**
   * Whether the principal acts as the host's own person: a window on this host
   * or a device that person paired. A device a hub roster admitted journals as
   * `remote-device` too, so the actor alone cannot tell the two apart.
   */
  readonly actsAsHostPerson: boolean;
}

/**
 * Only the host's own person changes the flows. A turn's agent, a routine and
 * the host itself journal as `agent` or `system`, and no tool writes them. The
 * store checks this itself rather than relying on every caller to keep a
 * hub-paired device out first.
 */
function actsAsPerson(author: ReviewFlowsAuthor): boolean {
  const kind = author.actor.kind;
  return (
    author.actsAsHostPerson &&
    (kind === "local-user" || kind === "remote-device" || kind === "owner-unlock")
  );
}

const REFUSAL_MESSAGES = {
  malformed: "That change is not valid.",
  "stale-version": "Review flows changed since you opened them. Reload and try again.",
  "not-the-person": "Only you can change review flows, from a window or a device you paired.",
} as const;

export function refusedReviewFlows(reason: keyof typeof REFUSAL_MESSAGES): ReviewFlowsRefusal {
  return { kind: "review-flows-refused", reason, message: REFUSAL_MESSAGES[reason] };
}

/**
 * The names a save is measured with where the host's model roles are not
 * there to ask: a role outside the built-in ones reads under its id.
 */
const namedOrById: ModelRoleNames = (modelRole) => builtInModelRoleName(modelRole) ?? modelRole;

/**
 * The person's review flows, rebuilt from the journal at start and kept on
 * this host only: no hub or spoke receives them, and no thread carries them.
 * Every change journals the whole new document under the record's expected
 * version, so a stale editor is refused, never merged.
 */
export class ReviewFlowsStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #roleNames: () => ModelRoleNames | undefined;
  #document: ReviewFlowsDocument = EMPTY_REVIEW_FLOWS_DOCUMENT;
  #version = 0;

  constructor(options: {
    readonly journal: JournalPort;
    readonly uuid: () => string;
    readonly clock: () => string;
    /**
     * The host's model roles' names as they are now, read at each save: the
     * block is measured with the names it prints. A role that is gone has no
     * name. Undefined until the host's model roles are there to ask.
     */
    readonly roleNames?: () => ModelRoleNames | undefined;
  }) {
    this.#journal = options.journal;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#roleNames = options.roleNames ?? (() => undefined);
    this.#hydrate();
  }

  /** The flows as they are now. A host with nothing stored has no flow and sends no thread anything. */
  document(): ReviewFlowsDocument {
    return this.#document;
  }

  view(canChange: boolean): ReviewFlowsView {
    return {
      kind: "review-flows",
      document: this.#document,
      version: this.#version,
      canChange,
    };
  }

  change(command: ChangeReviewFlows, author: ReviewFlowsAuthor): ReviewFlowsResult {
    if (!actsAsPerson(author)) return refusedReviewFlows("not-the-person");
    if (command.expectedVersion !== this.#version) return refusedReviewFlows("stale-version");
    const verdict = checkReviewFlowsSave({
      stored: this.#document,
      next: command.document,
      roleNames: this.#roleNames() ?? namedOrById,
    });
    if (verdict.kind === "refused") {
      const { kind: _refused, ...problem } = verdict;
      return { kind: "review-flows-refused", ...problem };
    }
    const payload = decodeReviewFlowsChanged({ document: verdict.document });
    this.#journal.append({
      aggregate: {
        aggregateType: REVIEW_FLOWS_AGGREGATE_TYPE,
        aggregateId: decodeAggregateId(REVIEW_FLOWS_AGGREGATE_ID),
      },
      expectedVersion: decodeAggregateVersion(this.#version),
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: REVIEW_FLOWS_CHANGED,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: author.actor,
          occurredAt: this.#clock(),
          payload,
        },
      ],
    });
    this.#document = payload.document;
    this.#version += 1;
    return this.view(true);
  }

  #hydrate(): void {
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      REVIEW_FLOWS_AGGREGATE_TYPE,
    ])) {
      if (envelope.eventName !== REVIEW_FLOWS_CHANGED) continue;
      this.#document = decodeReviewFlowsChanged(envelope.payload).document;
      this.#version = envelope.aggregateVersion;
    }
  }
}
