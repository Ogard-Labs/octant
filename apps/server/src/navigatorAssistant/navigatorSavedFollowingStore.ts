import { randomUUID } from "node:crypto";
import {
  MAX_NAVIGATOR_SAVED_SELECTIONS,
  NAVIGATOR_ASSISTANT_EVENT_NAMES,
  decodeNavigatorSavedSelectionRemoved,
  decodeNavigatorSavedSelectionSaved,
  decodeNavigatorSavedSelectionsCleared,
  type AggregateVersion,
  type EventEnvelope,
  type NavigatorSavedSelectionId,
  type NavigatorSavedSelectionRemoved,
  type NavigatorSavedSelectionSaved,
  type NavigatorSavedSelectionsCleared,
  type NavigatorSavedTarget,
  type UtcTimestamp,
} from "@octant/contracts";
import { navigatorSavedSelectionId } from "@octant/domain";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";

export const NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_TYPE = "navigator-saved-following";

/**
 * Host-wide singleton aggregate for Navigator's explicit Saved following
 * selections. Separate from the window-local Recent list (which stays
 * ephemeral in memory) and from Navigator's conversation binding.
 */
export const NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_ID = "00000000-0000-4000-8000-000000000932";

const NAVIGATOR_SAVED_FOLLOWING_ACTOR = {
  kind: "system",
  actorId: NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_ID,
} as const;

const REPLAY_BATCH_SIZE = 1_000;
const MAX_CONFLICT_RETRIES = 4;

type JournalPort = Pick<Journal, "append" | "replayAggregateType">;

export interface NavigatorSavedSelectionRecord {
  readonly selectionId: NavigatorSavedSelectionId;
  readonly target: NavigatorSavedTarget;
  readonly savedAt: UtcTimestamp;
}

export class NavigatorSavedFollowingStoreError extends Error {
  override readonly name = "NavigatorSavedFollowingStoreError";
  constructor(
    readonly category: "limit" | "invalid" | "failed",
    message: string,
  ) {
    super(message);
  }
}

export interface NavigatorSavedFollowingStore {
  list(): ReadonlyArray<NavigatorSavedSelectionRecord>;
  has(selectionId: NavigatorSavedSelectionId): boolean;
  save(input: {
    readonly target: NavigatorSavedTarget;
    readonly savedAt: string;
  }): NavigatorSavedSelectionRecord;
  remove(input: {
    readonly selectionId: NavigatorSavedSelectionId;
    readonly removedAt: string;
  }): boolean;
  clear(input: { readonly clearedAt: string }): boolean;
}

export interface JournalNavigatorSavedFollowingStoreOptions {
  readonly journal: JournalPort;
  readonly uuid?: () => string;
  readonly onChanged?: () => void;
}

/**
 * Durable journal-backed store for Navigator's explicit Saved selections.
 *
 * Only stable opaque identities (`selectionId`, `target`, timestamps) are
 * written to the journal — never titles, Project names, summaries, progress
 * lines, or decisions. Construction rebuilds state idempotently by replaying
 * `navigator-saved-following` so explicit selections survive window closes,
 * reconnects, and full host restarts without risking stale or revoked text in
 * append-only history.
 */
export class JournalNavigatorSavedFollowingStore implements NavigatorSavedFollowingStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #onChanged: (() => void) | undefined;
  readonly #selections = new Map<string, NavigatorSavedSelectionRecord>();
  #version = 0;

  constructor(options: JournalNavigatorSavedFollowingStoreOptions) {
    this.#journal = options.journal;
    this.#uuid = options.uuid ?? randomUUID;
    this.#onChanged = options.onChanged;
    this.#rebuild();
  }

  list(): ReadonlyArray<NavigatorSavedSelectionRecord> {
    return [...this.#selections.values()];
  }

  has(selectionId: NavigatorSavedSelectionId): boolean {
    return this.#selections.has(String(selectionId));
  }

  save(input: {
    readonly target: NavigatorSavedTarget;
    readonly savedAt: string;
  }): NavigatorSavedSelectionRecord {
    const selectionId = navigatorSavedSelectionId(input.target);
    let payload: NavigatorSavedSelectionSaved;
    try {
      payload = decodeNavigatorSavedSelectionSaved({
        selectionId,
        target: input.target,
        savedAt: input.savedAt,
      });
    } catch {
      throw new NavigatorSavedFollowingStoreError(
        "invalid",
        "Saved following selection is not valid.",
      );
    }

    for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt += 1) {
      const existing = this.#selections.get(String(payload.selectionId));
      if (existing !== undefined && sameTarget(existing.target, payload.target)) {
        return existing;
      }
      if (existing === undefined && this.#selections.size >= MAX_NAVIGATOR_SAVED_SELECTIONS) {
        throw new NavigatorSavedFollowingStoreError(
          "limit",
          `Navigator can save at most ${String(MAX_NAVIGATOR_SAVED_SELECTIONS)} selections.`,
        );
      }
      try {
        const committed = this.#journal.append({
          aggregate: {
            aggregateType: NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_TYPE,
            aggregateId: NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_ID,
          },
          expectedVersion: this.#version as AggregateVersion,
          events: [
            {
              eventId: this.#uuid(),
              eventName: NAVIGATOR_ASSISTANT_EVENT_NAMES.selectionSaved,
              eventVersion: 1,
              correlationId: this.#uuid(),
              actor: NAVIGATOR_SAVED_FOLLOWING_ACTOR,
              occurredAt: payload.savedAt,
              payload,
            },
          ],
        });
        const envelope = committed.events[0];
        if (envelope !== undefined) {
          this.#version = envelope.aggregateVersion;
        } else {
          this.#version += 1;
        }
        this.#applySaved(payload);
        this.#onChanged?.();
        return {
          selectionId: payload.selectionId,
          target: payload.target,
          savedAt: payload.savedAt,
        };
      } catch (error) {
        if (error instanceof ConcurrencyConflict) {
          this.#rebuild();
          continue;
        }
        throw new NavigatorSavedFollowingStoreError(
          "failed",
          "Saved following selection could not be recorded.",
        );
      }
    }
    throw new NavigatorSavedFollowingStoreError(
      "failed",
      "Saved following selection changed concurrently; try again.",
    );
  }

  remove(input: {
    readonly selectionId: NavigatorSavedSelectionId;
    readonly removedAt: string;
  }): boolean {
    let payload: NavigatorSavedSelectionRemoved;
    try {
      payload = decodeNavigatorSavedSelectionRemoved({
        selectionId: input.selectionId,
        removedAt: input.removedAt,
      });
    } catch {
      throw new NavigatorSavedFollowingStoreError(
        "invalid",
        "Saved following removal is not valid.",
      );
    }

    for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt += 1) {
      if (!this.#selections.has(String(payload.selectionId))) {
        return false;
      }
      try {
        const committed = this.#journal.append({
          aggregate: {
            aggregateType: NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_TYPE,
            aggregateId: NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_ID,
          },
          expectedVersion: this.#version as AggregateVersion,
          events: [
            {
              eventId: this.#uuid(),
              eventName: NAVIGATOR_ASSISTANT_EVENT_NAMES.selectionRemoved,
              eventVersion: 1,
              correlationId: this.#uuid(),
              actor: NAVIGATOR_SAVED_FOLLOWING_ACTOR,
              occurredAt: payload.removedAt,
              payload,
            },
          ],
        });
        const envelope = committed.events[0];
        this.#version = envelope !== undefined ? envelope.aggregateVersion : this.#version + 1;
        this.#applyRemoved(payload);
        this.#onChanged?.();
        return true;
      } catch (error) {
        if (error instanceof ConcurrencyConflict) {
          this.#rebuild();
          continue;
        }
        throw new NavigatorSavedFollowingStoreError(
          "failed",
          "Saved following selection could not be removed.",
        );
      }
    }
    throw new NavigatorSavedFollowingStoreError(
      "failed",
      "Saved following selection changed concurrently; try again.",
    );
  }

  clear(input: { readonly clearedAt: string }): boolean {
    let payload: NavigatorSavedSelectionsCleared;
    try {
      payload = decodeNavigatorSavedSelectionsCleared({ clearedAt: input.clearedAt });
    } catch {
      throw new NavigatorSavedFollowingStoreError(
        "invalid",
        "Saved following clear timestamp is not valid.",
      );
    }

    for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt += 1) {
      if (this.#selections.size === 0) return false;
      try {
        const committed = this.#journal.append({
          aggregate: {
            aggregateType: NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_TYPE,
            aggregateId: NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_ID,
          },
          expectedVersion: this.#version as AggregateVersion,
          events: [
            {
              eventId: this.#uuid(),
              eventName: NAVIGATOR_ASSISTANT_EVENT_NAMES.selectionsCleared,
              eventVersion: 1,
              correlationId: this.#uuid(),
              actor: NAVIGATOR_SAVED_FOLLOWING_ACTOR,
              occurredAt: payload.clearedAt,
              payload,
            },
          ],
        });
        const envelope = committed.events[0];
        this.#version = envelope !== undefined ? envelope.aggregateVersion : this.#version + 1;
        this.#selections.clear();
        this.#onChanged?.();
        return true;
      } catch (error) {
        if (error instanceof ConcurrencyConflict) {
          this.#rebuild();
          continue;
        }
        throw new NavigatorSavedFollowingStoreError(
          "failed",
          "Saved following selections could not be cleared.",
        );
      }
    }
    throw new NavigatorSavedFollowingStoreError(
      "failed",
      "Saved following selections changed concurrently; try again.",
    );
  }

  #rebuild(): void {
    this.#selections.clear();
    this.#version = 0;
    let afterSequence = 0;
    for (;;) {
      const batch = this.#journal.replayAggregateType({
        aggregateType: NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_TYPE,
        afterSequence,
        limit: REPLAY_BATCH_SIZE,
      });
      if (batch.length === 0) return;
      for (const envelope of batch) {
        afterSequence = envelope.globalSequence;
        this.#applyEnvelope(envelope);
      }
      if (batch.length < REPLAY_BATCH_SIZE) return;
    }
  }

  #applyEnvelope(envelope: EventEnvelope): void {
    if (
      envelope.aggregateType !== NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_TYPE ||
      String(envelope.aggregateId) !== NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_ID ||
      envelope.eventVersion !== 1
    ) {
      throw new NavigatorSavedFollowingStoreError(
        "failed",
        "Journaled saved following event does not match its aggregate.",
      );
    }
    if (envelope.aggregateVersion > this.#version) {
      this.#version = envelope.aggregateVersion;
    }
    if (envelope.eventName === NAVIGATOR_ASSISTANT_EVENT_NAMES.selectionSaved) {
      this.#applySaved(decodeNavigatorSavedSelectionSaved(envelope.payload));
      return;
    }
    if (envelope.eventName === NAVIGATOR_ASSISTANT_EVENT_NAMES.selectionRemoved) {
      this.#applyRemoved(decodeNavigatorSavedSelectionRemoved(envelope.payload));
      return;
    }
    if (envelope.eventName === NAVIGATOR_ASSISTANT_EVENT_NAMES.selectionsCleared) {
      decodeNavigatorSavedSelectionsCleared(envelope.payload);
      this.#selections.clear();
      return;
    }
    throw new NavigatorSavedFollowingStoreError(
      "failed",
      "Journaled saved following event name is unknown.",
    );
  }

  #applySaved(payload: NavigatorSavedSelectionSaved): void {
    this.#selections.set(String(payload.selectionId), {
      selectionId: payload.selectionId,
      target: payload.target,
      savedAt: payload.savedAt,
    });
  }

  #applyRemoved(payload: NavigatorSavedSelectionRemoved): void {
    this.#selections.delete(String(payload.selectionId));
  }
}

function sameTarget(left: NavigatorSavedTarget, right: NavigatorSavedTarget): boolean {
  if (left.kind !== right.kind) return false;
  if (String(left.hostId) !== String(right.hostId) || left.mode !== right.mode) return false;
  if (left.kind === "project-conversation" && right.kind === "project-conversation") {
    return String(left.projectId) === String(right.projectId);
  }
  if (left.kind === "thread" && right.kind === "thread") {
    return (
      String(left.threadId) === String(right.threadId) &&
      (left.projectId === null
        ? right.projectId === null
        : right.projectId !== null && String(left.projectId) === String(right.projectId))
    );
  }
  return false;
}
