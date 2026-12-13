import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventActor,
  EventId,
  NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
  NATIVE_HARNESS_SESSION_EVENT_NAMES,
  THREAD_FOLLOW_UP_SUGGESTIONS_AGGREGATE_TYPE,
  THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES,
  THREAD_SIDE_TASK_EVENT_NAMES,
  THREAD_SIDE_TASKS_AGGREGATE_TYPE,
  ThreadFollowUpActivated,
  ThreadFollowUpActivationReleased,
  ThreadFollowUpActivationUpdated,
  ThreadFollowUpNextMessageSpent,
  ThreadFollowUpsDismissed,
  ThreadFollowUpsSuggested,
  type SideTaskStarted,
  decodeNativeHarnessSession,
  decodeNativeHarnessTurnId,
  decodeThreadFollowUpSuggestions,
  decodeThreadFollowUpsSuggested,
  type FollowUpNextMessage,
  type FollowUpSuggestedBy,
  type NativeHarnessFollowUpCreation,
  type NativeHarnessFollowUpDelivery,
  type NativeHarnessFollowUpId,
  type NativeHarnessFollowUpSet,
  type OctantMode,
  type ProjectId,
  type ThreadFollowUpSuggestions,
} from "@octant/contracts";
import { holdsHostSettle, type ThreadFollowUpOffer } from "@octant/domain/thread-completion-policy";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

type JournalPort = Pick<Journal, "append" | "replayAggregateType">;

export function registerFollowUpSuggestionEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.suggested, 1, ThreadFollowUpsSuggested)
    .register(THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.activated, 1, ThreadFollowUpActivated)
    .register(
      THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.activationUpdated,
      1,
      ThreadFollowUpActivationUpdated,
    )
    .register(
      THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.activationReleased,
      1,
      ThreadFollowUpActivationReleased,
    )
    .register(
      THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.nextMessageSpent,
      1,
      ThreadFollowUpNextMessageSpent,
    )
    .register(THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.dismissed, 1, ThreadFollowUpsDismissed);
}

export interface FollowUpActivationRecord {
  readonly created: NativeHarnessFollowUpCreation;
  readonly sent?: boolean | undefined;
  readonly delivery?: NativeHarnessFollowUpDelivery | undefined;
}

interface SuggestionRecord {
  current: ThreadFollowUpsSuggested;
  activated: NativeHarnessFollowUpId[];
  /** Individual suggestions the person skipped in this set. */
  dismissedIds: NativeHarnessFollowUpId[];
  /** The person sent a message after this reply, so its predicted next message is gone. */
  nextMessageSpent: boolean;
  /** The person dismissed this whole set. */
  dismissed: boolean;
  /** What each activation created and whether it went out, so a retried confirmation gets the same answer. */
  created: Map<string, FollowUpActivationRecord>;
  /** Frames on this thread's own aggregate; harness frames replayed below do not count. */
  version: number;
}

/**
 * The latest reply's follow-up suggestions on each thread, rebuilt from the
 * journal. Suggestions a harness session journaled before they belonged to
 * every provider are read from those frames too, so a harness thread keeps
 * the offer it had.
 */
export class ThreadFollowUpSuggestionStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #clock: () => string;
  readonly #records = new Map<string, SuggestionRecord>();
  readonly #closedListeners = new Set<(threadId: string) => void>();
  /**
   * The thread each started follow-up or side task came from, by the thread it
   * created. Unlike the offer itself this outlives later replies: it is what
   * lets the sidebar nest a task under the thread that suggested it. The origin
   * is remembered alongside because only side-task children owe their parent a
   * report when their turns complete.
   */
  readonly #parents = new Map<string, { parent: string; origin: "follow-up" | "side-task" }>();

  constructor(options: {
    readonly journal: JournalPort;
    readonly uuid: () => string;
    readonly actor: typeof EventActor.Type;
    readonly clock: () => string;
  }) {
    this.#journal = options.journal;
    this.#uuid = options.uuid;
    this.#actor = decodeActor(options.actor);
    this.#clock = options.clock;
    this.#hydrate();
  }

  /** Every remembered follow-up link, newest first. */
  links(): ReadonlyArray<{ readonly threadId: string; readonly parentThreadId: string }> {
    return [...this.#parents].reverse().map(([threadId, link]) => ({
      threadId,
      parentThreadId: link.parent,
    }));
  }

  /**
   * The offering thread of a side-task-started child, or `undefined` when the
   * thread is no side-task child. Only side-task children owe their parent a
   * report; follow-up-suggestion children are ordinary independent threads.
   */
  sideTaskParentOf(threadId: string): string | undefined {
    const link = this.#parents.get(threadId);
    return link?.origin === "side-task" ? link.parent : undefined;
  }

  /**
   * Records in the projection that a side-task start created `childThreadId`.
   * The journaled fact lives on the offering thread's side-task aggregate;
   * this only mirrors it in memory, the way hydration does after a restart.
   */
  noteSideTaskStarted(parentThreadId: string, childThreadId: string): void {
    if (childThreadId === parentThreadId) return;
    this.#parents.set(childThreadId, { parent: parentThreadId, origin: "side-task" });
  }

  /** What activating this suggestion of the current set created, if it was activated. */
  activation(threadId: string, suggestionId: string): FollowUpActivationRecord | undefined {
    return this.#records.get(threadId)?.created.get(suggestionId);
  }

  /**
   * Durably records the settled delivery outcome of an activation (for example
   * after `continueHere` or `sendTurn` finishes), so replay after restart
   * preserves whether the prompt was sent.
   */
  updateActivation(
    threadId: string,
    suggestionId: NativeHarnessFollowUpId,
    outcome: {
      readonly sent?: boolean | undefined;
      readonly delivery?: NativeHarnessFollowUpDelivery | undefined;
    },
    actor?: typeof EventActor.Type,
  ): "updated" | "not-found" {
    const record = this.#records.get(threadId);
    const key = String(suggestionId);
    const existing = record?.created.get(key);
    if (record === undefined || existing === undefined) return "not-found";
    const payload: ThreadFollowUpActivationUpdated = {
      suggestionId,
      ...(outcome.sent === undefined ? {} : { sent: outcome.sent }),
      ...(outcome.delivery === undefined ? {} : { delivery: outcome.delivery }),
    };
    this.#append(
      threadId,
      record.version,
      THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.activationUpdated,
      payload,
      actor,
    );
    record.version += 1;
    applyActivationUpdate(record, payload);
    return "updated";
  }

  /**
   * Releases an unconfirmed same-thread claim after the host definitely
   * refused to deliver the prompt, returning the suggestion to open state.
   */
  releaseActivation(
    threadId: string,
    suggestionId: NativeHarnessFollowUpId,
    actor?: typeof EventActor.Type,
  ): "released" | "not-found" | "not-releasable" {
    const record = this.#records.get(threadId);
    const key = String(suggestionId);
    const existing = record?.created.get(key);
    if (record === undefined || existing === undefined) return "not-found";
    if (existing.created.kind !== "same-thread" || existing.delivery !== "unconfirmed") {
      return "not-releasable";
    }
    this.#append(
      threadId,
      record.version,
      THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.activationReleased,
      { suggestionId },
      actor,
    );
    record.version += 1;
    applyActivationRelease(record, suggestionId);
    return "released";
  }

  read(threadId: string): ThreadFollowUpSuggestions | undefined {
    const record = this.#records.get(threadId);
    if (record === undefined) return undefined;
    const { nextMessage, nextMessageAlternatives, ...current } = record.current;
    return decodeThreadFollowUpSuggestions({
      ...current,
      ...(nextMessage === undefined || record.nextMessageSpent
        ? {}
        : { nextMessage, ...(nextMessageAlternatives ? { nextMessageAlternatives } : {}) }),
      activatedFollowUpIds: record.activated,
      ...(record.dismissedIds.length === 0 ? {} : { dismissedFollowUpIds: record.dismissedIds }),
      ...(record.dismissed ? { dismissed: true } : {}),
    });
  }

  /** Whether an open suggestion keeps the host from settling the thread by itself. */
  holdsSettle(threadId: string): boolean {
    return holdsHostSettle(offerOf(this.#records.get(threadId)));
  }

  /**
   * Hears when a person starts the last open suggestion as a thread of its own
   * or dismisses the set, after it is journaled. Using one in the thread
   * itself says nothing, since the work goes on there, and neither does a
   * later reply replacing the set: that turn's own completion decides.
   */
  subscribeClosed(listener: (threadId: string) => void): () => void {
    this.#closedListeners.add(listener);
    return () => this.#closedListeners.delete(listener);
  }

  /**
   * Dismisses the current set, or skips one suggestion in it when
   * `suggestionId` is given; `turnId` names the set the person saw.
   */
  dismiss(
    threadId: string,
    turnId: string,
    actor?: typeof EventActor.Type,
    suggestionId?: NativeHarnessFollowUpId,
  ): "dismissed" | "suggestion-not-found" {
    const record = this.#records.get(threadId);
    if (record === undefined || String(record.current.followUps.turnId) !== turnId) {
      return "suggestion-not-found";
    }
    if (suggestionId !== undefined) {
      const suggestion = record.current.followUps.suggestions.find(
        (entry) => String(entry.id) === String(suggestionId),
      );
      if (suggestion === undefined) return "suggestion-not-found";
      if (
        record.dismissed ||
        record.dismissedIds.some((id) => String(id) === String(suggestion.id))
      ) {
        return "dismissed";
      }
      const held = holdsHostSettle(offerOf(record));
      this.#append(
        threadId,
        record.version,
        THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.dismissed,
        { turnId: record.current.followUps.turnId, suggestionId: suggestion.id },
        actor,
      );
      record.version += 1;
      record.dismissedIds.push(suggestion.id);
      if (held && !holdsHostSettle(offerOf(record))) this.#announceClosed(threadId);
      return "dismissed";
    }
    if (record.dismissed) return "dismissed";
    const held = holdsHostSettle(offerOf(record));
    this.#append(
      threadId,
      record.version,
      THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.dismissed,
      { turnId: record.current.followUps.turnId },
      actor,
    );
    record.version += 1;
    record.dismissed = true;
    if (held) this.#announceClosed(threadId);
    return "dismissed";
  }

  /**
   * What a completed reply offered. A reply without suggestions retires the
   * previous offer, which otherwise would sit over the composer long after
   * the conversation moved on; a thread that never had one writes nothing.
   */
  recordReply(input: {
    readonly threadId: string;
    readonly mode: OctantMode;
    readonly projectId?: ProjectId | undefined;
    readonly suggestedBy: FollowUpSuggestedBy;
    readonly followUps: NativeHarnessFollowUpSet | undefined;
    readonly nextMessage?: FollowUpNextMessage | undefined;
    readonly nextMessageAlternatives?: readonly FollowUpNextMessage[] | undefined;
  }): void {
    const record = this.#records.get(input.threadId);
    if (input.followUps === undefined && input.nextMessage === undefined) {
      const open = holdsHostSettle(offerOf(record)) || hasOpenNextMessage(record);
      if (!open) return;
    }
    const suggested = decodeThreadFollowUpsSuggested({
      threadId: input.threadId,
      mode: input.mode,
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      suggestedBy: {
        providerInstanceId: input.suggestedBy.providerInstanceId,
        modelId: input.suggestedBy.modelId,
      },
      followUps: input.followUps ?? {
        turnId: decodeNativeHarnessTurnId(this.#uuid()),
        suggestions: [],
      },
      ...(input.nextMessage === undefined
        ? {}
        : {
            nextMessage: input.nextMessage,
            ...(input.nextMessageAlternatives?.length
              ? { nextMessageAlternatives: input.nextMessageAlternatives }
              : {}),
          }),
    });
    const version = record?.version ?? 0;
    this.#append(
      input.threadId,
      version,
      THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.suggested,
      suggested,
    );
    this.#records.set(input.threadId, {
      current: suggested,
      activated: [],
      dismissedIds: [],
      nextMessageSpent: false,
      dismissed: false,
      created: new Map(),
      version: version + 1,
    });
  }

  /**
   * A turn started on the thread, so whatever the person sent, the reply's
   * prediction of it is spent. Without this the empty composer offered the
   * message just sent again for as long as the next turn ran, on every
   * surface reading the thread.
   */
  spendNextMessage(threadId: string): void {
    const record = this.#records.get(threadId);
    if (record === undefined || !hasOpenNextMessage(record)) return;
    this.#append(
      threadId,
      record.version,
      THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.nextMessageSpent,
      {
        turnId: record.current.followUps.turnId,
      },
    );
    record.version += 1;
    record.nextMessageSpent = true;
  }

  activate(
    threadId: string,
    suggestionId: NativeHarnessFollowUpId,
    created: NativeHarnessFollowUpCreation,
    /** Who took the suggestion, as the route resolved them; absent means the store's own actor. */
    actor?: typeof EventActor.Type,
    outcome?: {
      readonly sent?: boolean | undefined;
      readonly delivery?: NativeHarnessFollowUpDelivery | undefined;
    },
  ): "activated" | "suggestion-not-found" | "already-activated" {
    const record = this.#records.get(threadId);
    const suggestion = record?.current.followUps.suggestions.find(
      (entry) => String(entry.id) === String(suggestionId),
    );
    if (record === undefined || suggestion === undefined) return "suggestion-not-found";
    if (record.activated.some((id) => String(id) === String(suggestionId)))
      return "already-activated";
    const held = holdsHostSettle(offerOf(record));
    const activationRecord: FollowUpActivationRecord = {
      created,
      ...(outcome?.sent === undefined ? {} : { sent: outcome.sent }),
      ...(outcome?.delivery === undefined ? {} : { delivery: outcome.delivery }),
    };
    this.#append(
      threadId,
      record.version,
      THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.activated,
      {
        suggestionId,
        created,
        ...(outcome?.sent === undefined ? {} : { sent: outcome.sent }),
        ...(outcome?.delivery === undefined ? {} : { delivery: outcome.delivery }),
      },
      actor,
    );
    record.version += 1;
    record.activated.push(suggestion.id);
    record.created.set(String(suggestion.id), activationRecord);
    this.#rememberParent(threadId, created);
    if (held && !holdsHostSettle(offerOf(record))) this.#announceClosed(threadId);
    return "activated";
  }

  #announceClosed(threadId: string): void {
    for (const listener of this.#closedListeners) {
      try {
        listener(threadId);
      } catch {
        // The person's choice is journaled; a listener's failure cannot undo it.
      }
    }
  }

  #append(
    threadId: string,
    version: number,
    eventName: string,
    payload: unknown,
    actor: typeof EventActor.Type = this.#actor,
  ): void {
    this.#journal.append({
      aggregate: {
        aggregateType: THREAD_FOLLOW_UP_SUGGESTIONS_AGGREGATE_TYPE,
        aggregateId: decodeAggregateId(threadId),
      },
      expectedVersion: decodeAggregateVersion(version),
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor,
          occurredAt: this.#clock(),
          payload,
        },
      ],
    });
  }

  #hydrate(): void {
    const harnessOrigins = new Map<
      string,
      Pick<ThreadFollowUpSuggestions, "mode" | "projectId" | "suggestedBy">
    >();
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      THREAD_FOLLOW_UP_SUGGESTIONS_AGGREGATE_TYPE,
      NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
      THREAD_SIDE_TASKS_AGGREGATE_TYPE,
    ])) {
      const threadId = String(envelope.aggregateId);
      if (envelope.aggregateType === THREAD_FOLLOW_UP_SUGGESTIONS_AGGREGATE_TYPE) {
        this.#apply(threadId, envelope.eventName, envelope.payload);
      } else if (envelope.aggregateType === NATIVE_HARNESS_SESSION_AGGREGATE_TYPE) {
        this.#applyHarnessFrame(harnessOrigins, threadId, envelope.eventName, envelope.payload);
      } else if (
        envelope.aggregateType === THREAD_SIDE_TASKS_AGGREGATE_TYPE &&
        envelope.eventName === THREAD_SIDE_TASK_EVENT_NAMES.started
      ) {
        // A side-task start is journaled on the offering thread with the child
        // it created; that is the same "came from" fact a follow-up activation
        // records, so the child nests the same way.
        const started = envelope.payload as SideTaskStarted;
        const childThreadId = String(started.startedThreadId);
        if (childThreadId !== threadId) {
          this.#parents.set(childThreadId, { parent: threadId, origin: "side-task" });
        }
      }
    }
  }

  #apply(threadId: string, eventName: string, payload: unknown): void {
    const record = this.#records.get(threadId);
    if (eventName === THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.suggested) {
      this.#records.set(threadId, {
        current: payload as ThreadFollowUpsSuggested,
        activated: [],
        dismissedIds: [],
        nextMessageSpent: false,
        dismissed: false,
        created: new Map(),
        version: (record?.version ?? 0) + 1,
      });
    } else if (
      eventName === THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.nextMessageSpent &&
      record !== undefined
    ) {
      record.version += 1;
      record.nextMessageSpent = true;
    } else if (
      eventName === THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.dismissed &&
      record !== undefined
    ) {
      record.version += 1;
      const skipped = (payload as { readonly suggestionId?: NativeHarnessFollowUpId }).suggestionId;
      if (skipped === undefined) {
        record.dismissed = true;
      } else if (!record.dismissedIds.some((id) => String(id) === String(skipped))) {
        record.dismissedIds.push(skipped);
      }
    } else if (
      eventName === THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.activated &&
      record !== undefined
    ) {
      record.version += 1;
      this.#rememberParent(threadId, applyActivation(record, payload));
    } else if (
      eventName === THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.activationUpdated &&
      record !== undefined
    ) {
      record.version += 1;
      applyActivationUpdate(record, payload as ThreadFollowUpActivationUpdated);
    } else if (
      eventName === THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES.activationReleased &&
      record !== undefined
    ) {
      record.version += 1;
      applyActivationRelease(record, (payload as ThreadFollowUpActivationReleased).suggestionId);
    }
  }

  #rememberParent(parentThreadId: string, created: NativeHarnessFollowUpCreation): void {
    if (created.kind === "same-thread" || created.threadId === undefined) return;
    if (String(created.threadId) === parentThreadId) return;
    this.#parents.set(String(created.threadId), { parent: parentThreadId, origin: "follow-up" });
  }

  #applyHarnessFrame(
    origins: Map<string, Pick<ThreadFollowUpSuggestions, "mode" | "projectId" | "suggestedBy">>,
    threadId: string,
    eventName: string,
    payload: unknown,
  ): void {
    const names = NATIVE_HARNESS_SESSION_EVENT_NAMES;
    if (eventName === names.started) {
      const session = decodeNativeHarnessSession(payload);
      origins.set(threadId, {
        mode: session.mode,
        ...(session.projectId === undefined ? {} : { projectId: session.projectId }),
        suggestedBy: {
          providerInstanceId: session.lead.providerInstanceId,
          modelId: session.lead.modelId,
        },
      });
      return;
    }
    const origin = origins.get(threadId);
    if (origin === undefined) return;
    if (eventName === names.followUpsSuggested) {
      const version = this.#records.get(threadId)?.version ?? 0;
      this.#records.set(threadId, {
        current: { threadId, ...origin, followUps: payload as NativeHarnessFollowUpSet },
        activated: [],
        dismissedIds: [],
        nextMessageSpent: false,
        dismissed: false,
        created: new Map(),
        version,
      });
    } else if (eventName === names.followUpActivated) {
      const record = this.#records.get(threadId);
      if (record !== undefined) this.#rememberParent(threadId, applyActivation(record, payload));
    }
  }
}

function offerOf(record: SuggestionRecord | undefined): ThreadFollowUpOffer | undefined {
  return record === undefined
    ? undefined
    : {
        followUps: record.current.followUps,
        // Use prompt puts a suggestion in this thread's own composer, so the
        // work goes on here: only one started as a thread of its own is done
        // with, and the hold lasts until the next reply replaces the set.
        activatedFollowUpIds: record.activated.filter(
          (id) => record.created.get(String(id))?.created.kind !== "same-thread",
        ),
        dismissedFollowUpIds: record.dismissedIds,
        dismissed: record.dismissed,
      };
}

function hasOpenNextMessage(record: SuggestionRecord | undefined): boolean {
  return record?.current.nextMessage !== undefined && !record.nextMessageSpent;
}

function applyActivation(
  record: SuggestionRecord,
  payload: unknown,
): NativeHarnessFollowUpCreation {
  const activation = payload as {
    readonly suggestionId: NativeHarnessFollowUpId;
    readonly created: NativeHarnessFollowUpCreation;
    readonly sent?: boolean | undefined;
    readonly delivery?: NativeHarnessFollowUpDelivery | undefined;
  };
  record.activated.push(activation.suggestionId);
  record.created.set(String(activation.suggestionId), {
    created: activation.created,
    ...(activation.sent === undefined ? {} : { sent: activation.sent }),
    ...(activation.delivery === undefined ? {} : { delivery: activation.delivery }),
  });
  return activation.created;
}

function applyActivationUpdate(
  record: SuggestionRecord,
  update: ThreadFollowUpActivationUpdated,
): void {
  const key = String(update.suggestionId);
  const existing = record.created.get(key);
  if (existing === undefined) return;
  if (update.sent === false) {
    record.created.set(key, { created: existing.created, sent: false });
    return;
  }
  const sent = update.sent ?? existing.sent;
  const delivery = update.delivery ?? existing.delivery;
  record.created.set(key, {
    created: existing.created,
    ...(sent === undefined ? {} : { sent }),
    ...(delivery === undefined ? {} : { delivery }),
  });
}

function applyActivationRelease(
  record: SuggestionRecord,
  suggestionId: NativeHarnessFollowUpId,
): void {
  const key = String(suggestionId);
  record.created.delete(key);
  const index = record.activated.findIndex((id) => String(id) === key);
  if (index !== -1) record.activated.splice(index, 1);
}
