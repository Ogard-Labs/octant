import { createHash } from "node:crypto";
import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventActor,
  EventId,
  EventName,
  MAX_THREAD_LINKED_ISSUES,
  THREAD_LINKED_ISSUE_EVENT_NAMES,
  THREAD_LINKED_ISSUES_AGGREGATE,
  TRACKER_ISSUE_WRITE_RECORDED,
  TRACKER_ISSUE_WRITES_AGGREGATE,
  UtcTimestamp,
  decodeThreadIssueLinked,
  decodeThreadIssueUnlinked,
  decodeTrackerIssueWriteRecorded,
  type EventActor as EventActorValue,
  type EventEnvelope,
  type LinkedIssueRef,
  type LinkedIssueSource,
  type ThreadLinkedIssue,
  type TrackerIssueWriteRecorded,
} from "@octant/contracts";
import { sameLinkedIssue } from "@octant/domain/tracker-issue-write-policy";
import { Schema } from "effect";
import { readAggregateVersion } from "../persistence/chatProjection";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import type { SqliteConnection } from "../persistence/sqlitePort";

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const PAGE = 1_000;
const MAX_APPEND_ATTEMPTS = 3;

/** A write record as a caller states it; the store decodes it into the event. */
export type TrackerIssueWriteInput = Omit<TrackerIssueWriteRecorded, "threadId"> & {
  readonly threadId: string;
};

export type LinkIssueOutcome =
  | {
      readonly status: "linked" | "unchanged";
      readonly linkedIssues: ReadonlyArray<ThreadLinkedIssue>;
    }
  | { readonly status: "refused"; readonly reason: "too-many" };

export type UnlinkIssueOutcome =
  | { readonly status: "unlinked"; readonly linkedIssues: ReadonlyArray<ThreadLinkedIssue> }
  | { readonly status: "refused"; readonly reason: "not-linked" };

/** SHA-256 of a comment's text: what the journal keeps instead of the text. */
export function commentDigest(body: string): string {
  return createHash("sha256").update(body, "utf8").digest("hex");
}

/**
 * A thread's linked issues and the tracker writes made for them, each on an
 * aggregate of its own keyed by the thread, so neither races the thread's
 * version. Both are folded from the journal on read: the journal is the
 * record, and there is nothing else to rebuild.
 */
export class ThreadLinkedIssueStore {
  readonly #journal: Pick<Journal, "append" | "replayAggregate">;
  readonly #connection: SqliteConnection;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #actor: EventActorValue;
  readonly #linkedCache = new Map<
    string,
    { readonly version: number; readonly linked: ReadonlyArray<ThreadLinkedIssue> }
  >();

  constructor(options: {
    readonly journal: Pick<Journal, "append" | "replayAggregate">;
    readonly connection: SqliteConnection;
    readonly uuid: () => string;
    readonly clock: () => string;
    /** The host's own actor, for links and writes no person made. */
    readonly actor: EventActorValue;
  }) {
    this.#journal = options.journal;
    this.#connection = options.connection;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#actor = decodeActor(options.actor);
  }

  /** The thread's linked issues, oldest link first. */
  list(threadId: string): ReadonlyArray<ThreadLinkedIssue> {
    return this.#linkedAt(
      threadId,
      readAggregateVersion(this.#connection, THREAD_LINKED_ISSUES_AGGREGATE, threadId),
    );
  }

  /**
   * {@link list} for a whole thread list, keyed by thread id. The versions are
   * read in one statement: a list read that asked per thread spent 1,400
   * statements at 6,000 threads, almost all on threads with no linked issue.
   */
  listForThreads(
    threadIds: ReadonlyArray<string>,
  ): ReadonlyMap<string, ReadonlyArray<ThreadLinkedIssue>> {
    const versions = new Map<string, number>();
    if (threadIds.length > 0) {
      // The first index probe skips the entire join on a store that never
      // linked an issue. Otherwise probe the same index once per listed id.
      const rows = this.#connection
        .prepare(
          `SELECT head.aggregate_id, head.aggregate_version
           FROM (SELECT aggregate_type FROM aggregate_heads WHERE aggregate_type = ? LIMIT 1) AS links
           CROSS JOIN json_each(?) AS thread
           CROSS JOIN aggregate_heads AS head
             ON head.aggregate_type = links.aggregate_type AND head.aggregate_id = thread.value`,
        )
        .all(
          THREAD_LINKED_ISSUES_AGGREGATE,
          JSON.stringify([...new Set(threadIds)]),
        ) as ReadonlyArray<{
        readonly aggregate_id: string;
        readonly aggregate_version: number;
      }>;
      for (const row of rows) versions.set(row.aggregate_id, row.aggregate_version);
    }
    const linked = new Map<string, ReadonlyArray<ThreadLinkedIssue>>();
    for (const id of threadIds) linked.set(id, this.#linkedAt(id, versions.get(id) ?? 0));
    return linked;
  }

  #linkedAt(threadId: string, version: number): ReadonlyArray<ThreadLinkedIssue> {
    if (version === 0) {
      this.#linkedCache.delete(threadId);
      return [];
    }
    const cached = this.#linkedCache.get(threadId);
    if (cached !== undefined && cached.version === version) return cached.linked;
    const linked: ThreadLinkedIssue[] = [];
    for (const event of this.#events(THREAD_LINKED_ISSUES_AGGREGATE, threadId)) {
      if (event.eventName === THREAD_LINKED_ISSUE_EVENT_NAMES.linked) {
        const payload = decodeThreadIssueLinked(event.payload);
        if (linked.some((entry) => sameLinkedIssue(entry.issue, payload.issue))) continue;
        linked.push({ issue: payload.issue, source: payload.source, linkedAt: payload.linkedAt });
      } else if (event.eventName === THREAD_LINKED_ISSUE_EVENT_NAMES.unlinked) {
        const payload = decodeThreadIssueUnlinked(event.payload);
        const index = linked.findIndex((entry) => sameLinkedIssue(entry.issue, payload.issue));
        if (index >= 0) linked.splice(index, 1);
      }
    }
    if (this.#linkedCache.size >= 1_024) {
      const oldest = this.#linkedCache.keys().next().value;
      if (oldest !== undefined) this.#linkedCache.delete(oldest);
    }
    this.#linkedCache.set(threadId, { version, linked });
    return linked;
  }

  link(
    threadId: string,
    issue: LinkedIssueRef,
    source: LinkedIssueSource,
    actor?: EventActorValue,
  ): LinkIssueOutcome {
    return this.#appendDeciding<LinkIssueOutcome>(
      THREAD_LINKED_ISSUES_AGGREGATE,
      threadId,
      actor,
      () => {
        const current = this.list(threadId);
        if (current.some((entry) => sameLinkedIssue(entry.issue, issue))) {
          return { outcome: { status: "unchanged", linkedIssues: current } };
        }
        if (current.length >= MAX_THREAD_LINKED_ISSUES) {
          return { outcome: { status: "refused", reason: "too-many" } };
        }
        const linkedAt = decodeTimestamp(this.#clock());
        return {
          eventName: THREAD_LINKED_ISSUE_EVENT_NAMES.linked,
          payload: { threadId, issue, source, linkedAt },
          outcome: {
            status: "linked",
            linkedIssues: [...current, { issue, source, linkedAt }],
          },
        };
      },
    );
  }

  unlink(threadId: string, issue: LinkedIssueRef, actor?: EventActorValue): UnlinkIssueOutcome {
    return this.#appendDeciding<UnlinkIssueOutcome>(
      THREAD_LINKED_ISSUES_AGGREGATE,
      threadId,
      actor,
      () => {
        const current = this.list(threadId);
        if (!current.some((entry) => sameLinkedIssue(entry.issue, issue))) {
          return { outcome: { status: "refused", reason: "not-linked" } };
        }
        return {
          eventName: THREAD_LINKED_ISSUE_EVENT_NAMES.unlinked,
          payload: { threadId, issue },
          outcome: {
            status: "unlinked",
            linkedIssues: current.filter((entry) => !sameLinkedIssue(entry.issue, issue)),
          },
        };
      },
    );
  }

  /** Every tracker write recorded for the thread, oldest first. */
  writes(threadId: string): ReadonlyArray<TrackerIssueWriteRecorded> {
    return this.#events(TRACKER_ISSUE_WRITES_AGGREGATE, threadId)
      .filter((event) => event.eventName === TRACKER_ISSUE_WRITE_RECORDED)
      .map((event) => decodeTrackerIssueWriteRecorded(event.payload));
  }

  recordWrite(record: TrackerIssueWriteInput, actor?: EventActorValue): void {
    this.#appendDeciding(TRACKER_ISSUE_WRITES_AGGREGATE, String(record.threadId), actor, () => ({
      eventName: TRACKER_ISSUE_WRITE_RECORDED,
      payload: decodeTrackerIssueWriteRecorded(record),
      outcome: undefined,
    }));
  }

  #events(aggregateType: string, threadId: string): ReadonlyArray<EventEnvelope> {
    const events: EventEnvelope[] = [];
    let afterVersion = 0;
    for (;;) {
      const page = this.#journal.replayAggregate({
        aggregateType,
        aggregateId: threadId,
        afterVersion,
        limit: PAGE,
      });
      events.push(...page);
      const last = page.at(-1);
      if (page.length < PAGE || last === undefined) return events;
      afterVersion = last.aggregateVersion;
    }
  }

  /**
   * Decides against the aggregate as it stands and appends at that version;
   * a writer that got there first makes it decide again.
   */
  #appendDeciding<T>(
    aggregateType: string,
    threadId: string,
    actor: EventActorValue | undefined,
    decide: () => {
      readonly eventName?: string;
      readonly payload?: unknown;
      readonly outcome: T;
    },
  ): T {
    const aggregateId = decodeAggregateId(threadId);
    for (let attempt = 0; ; attempt += 1) {
      const expectedVersion = decodeAggregateVersion(
        readAggregateVersion(this.#connection, aggregateType, aggregateId),
      );
      const decision = decide();
      if (decision.eventName === undefined) return decision.outcome;
      try {
        this.#journal.append({
          aggregate: { aggregateType, aggregateId },
          expectedVersion,
          events: [
            {
              eventId: decodeEventId(this.#uuid()),
              eventName: decodeEventName(decision.eventName),
              eventVersion: 1,
              correlationId: decodeCorrelationId(this.#uuid()),
              actor: actor ?? this.#actor,
              occurredAt: decodeTimestamp(this.#clock()),
              payload: decision.payload,
            },
          ],
        });
        return decision.outcome;
      } catch (error) {
        if (error instanceof ConcurrencyConflict && attempt + 1 < MAX_APPEND_ATTEMPTS) continue;
        throw error;
      }
    }
  }
}
