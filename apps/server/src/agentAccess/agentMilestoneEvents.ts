import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  ReplayCursor,
  THREAD_WAKEUP_CHANGED,
  THREAD_WAKEUP_CHANGED_V2,
  ThreadWakeupChangedV2,
  type EventEnvelope,
} from "@octant/contracts";
import { Option, Schema } from "effect";
import type { Journal } from "../persistence/journal";
import { COORDINATOR_ESCALATION_EVENT_NAMES } from "../coordinator/coordinatorEscalationJournal";
import { threadNotificationFactOf } from "../remote/threadNotificationDeliveryService";

const SCAN_LIMIT = 128;
const decodeReplay = Schema.decodeUnknownSync(ReplayCursor);
const MAX_REPLAY_ROWS = 50_000;
const MAX_AGE_SCAN = 1_024;
const CURSOR_IV_BYTES = 12;
const CURSOR_TAG_BYTES = 16;

export const AGENT_EVENTS_EXTENSION = "io.modelcontextprotocol/events";
export const AGENT_EVENTS_VERSION = "2026-07-28";

/** The watch signal kinds a pull request wake can name, in the words its summary uses. */
const WAKE_SIGNALS = {
  "checks-passed": "checks passed",
  "checks-failed": "checks failed",
  "review-decision": "the review decision changed",
  review: "a review arrived",
  comment: "a comment arrived",
  conflict: "the branch has a conflict",
  behind: "the branch is behind its base",
  "workflow-approval": "a workflow run awaits approval",
  "merge-queue-removed": "it left the merge queue",
  merged: "it merged",
  closed: "it closed",
} as const;
type WakeSignal = keyof typeof WAKE_SIGNALS;

const eventTypes = {
  "thread.turn_settled": {
    description: "An Octant thread's turn completed or failed.",
    properties: { turnId: { type: "string" }, status: { enum: ["completed", "failed"] } },
    required: ["turnId", "status"],
  },
  "thread.input_required": {
    description: "A question or approval was requested in an Octant thread.",
    properties: { requestId: { type: "string" }, kind: { enum: ["question", "approval"] } },
    required: ["requestId", "kind"],
  },
  "thread.turn_stopped": {
    description: "An Octant thread's turn was stopped before it completed.",
    properties: { turnId: { type: "string" }, reason: { enum: ["interrupted", "cancelled"] } },
    required: ["turnId", "reason"],
  },
  "thread.input_resolved": {
    description: "A question or approval in an Octant thread is no longer waiting.",
    properties: { requestId: { type: "string" }, kind: { enum: ["question", "approval"] } },
    required: ["requestId", "kind"],
  },
  "thread.pull_request_wake": {
    description: "A pull request watch in an Octant thread woke it.",
    properties: {
      repository: { type: "string" },
      number: { type: "integer" },
      signals: { type: "array", items: { enum: Object.keys(WAKE_SIGNALS) } },
      summary: { type: "string" },
    },
    required: ["repository", "number", "signals", "summary"],
  },
} as const;

/** The entry that follows several of the types above on one subscription. */
const SEVERAL = "thread.milestones";
/** At most this many threads in one subscription's filter. */
export const MAX_FILTER_THREADS = 64;

export type FactName = keyof typeof eventTypes;
export type MilestoneName = FactName | typeof SEVERAL;
export type JsonObject = Readonly<Record<string, unknown>>;
export type RpcId = number | string;

export interface MilestoneFilter {
  readonly grantId: string;
  readonly name: MilestoneName;
  /** Sorted; absent means every thread the grant may read. */
  readonly threadIds?: ReadonlyArray<string>;
  /** Sorted, and only for `thread.milestones`; absent means every type. */
  readonly types?: ReadonlyArray<FactName>;
  /** Asked for each event's thread, so a thread the grant can no longer read is skipped. */
  readonly readable: (threadId: string) => boolean;
}

export interface Milestone {
  readonly eventId: string;
  readonly name: MilestoneName;
  readonly timestamp: string;
  readonly data: JsonObject;
}

export function isMilestoneName(name: unknown): name is MilestoneName {
  return typeof name === "string" && (name === SEVERAL || Object.hasOwn(eventTypes, name));
}

export function isFactName(name: unknown): name is FactName {
  return typeof name === "string" && Object.hasOwn(eventTypes, name);
}

/**
 * What a cursor and a webhook subscription are bound to beside the grant and
 * the name. A filter of one thread keeps the binding it had when a
 * subscription followed exactly one thread, so cursors issued then still read.
 */
export function filterBinding(filter: MilestoneFilter): string | JsonObject {
  const [only] = filter.threadIds ?? [];
  return filter.types === undefined && filter.threadIds?.length === 1 && only !== undefined
    ? only
    : { threadIds: filter.threadIds ?? null, types: filter.types ?? null };
}

export function milestoneCatalog(webhooks: boolean): ReadonlyArray<JsonObject> {
  const delivery = webhooks ? ["poll", "push", "webhook"] : ["poll", "push"];
  const threads = {
    threadId: { type: "string", minLength: 1, maxLength: 64 },
    threadIds: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 64 },
      minItems: 1,
      maxItems: MAX_FILTER_THREADS,
    },
  };
  const single = Object.entries(eventTypes).map(([name, type]) => ({
    name,
    description: `${type.description} ${POLL_PAGE}`,
    delivery,
    inputSchema: { type: "object", properties: threads, additionalProperties: false },
    payloadSchema: {
      type: "object",
      properties: { threadId: { type: "string" }, ...type.properties },
      required: ["threadId", ...type.required],
      additionalProperties: false,
    },
  }));
  const names = Object.keys(eventTypes);
  return [
    ...single,
    {
      name: SEVERAL,
      description: `Any of the chosen Octant thread events, on one subscription. Each event names its type. ${POLL_PAGE}`,
      delivery,
      inputSchema: {
        type: "object",
        properties: {
          ...threads,
          types: {
            type: "array",
            items: { enum: names },
            minItems: 1,
            maxItems: names.length,
          },
        },
        additionalProperties: false,
      },
      payloadSchema: {
        type: "object",
        properties: { type: { enum: names }, threadId: { type: "string" } },
        required: ["type", "threadId"],
      },
    },
  ];
}

/** Cursors survive a host restart without exposing the journal's global sequence. */
export function milestoneCursorKey(path: string): () => Buffer {
  let key: Buffer | undefined;
  return () => {
    if (key !== undefined) return key;
    try {
      writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
    const bytes = readFileSync(path);
    if (bytes.length !== 32) throw new Error("Invalid agent event cursor key");
    key = bytes;
    return key;
  };
}

type MilestoneJournal = Pick<Journal, "headSequence" | "replay" | "replayAggregate"> & {
  readonly subscribeCommitted: (wake: () => void) => () => void;
};

export class AgentMilestoneEvents {
  readonly #journal: MilestoneJournal;
  readonly #key: () => Buffer;
  readonly #clock: () => number;

  constructor(journal: MilestoneJournal, key: () => Buffer, clock: () => number = Date.now) {
    this.#journal = journal;
    this.#key = key;
    this.#clock = clock;
  }

  position(filter: MilestoneFilter, cursor: string | null, maxAgeMs?: number) {
    const head = this.#journal.headSequence();
    if (cursor === null) return { sequence: head, truncated: false };
    const sequence = this.#readCursor(filter, cursor);
    if (sequence === undefined || sequence > head || head - sequence > MAX_REPLAY_ROWS) {
      return { sequence: head, truncated: true };
    }
    if (maxAgeMs === undefined || sequence === head) return { sequence, truncated: false };
    const cutoff = this.#clock() - maxAgeMs;
    let seek = sequence;
    while (seek < head && seek - sequence < MAX_AGE_SCAN) {
      const rows = this.#journal.replay(decodeReplay({ afterSequence: seek, limit: SCAN_LIMIT }));
      if (rows.length === 0) return { sequence: head, truncated: true };
      for (const row of rows) {
        if (row.globalSequence > head || Date.parse(row.occurredAt) >= cutoff) {
          return { sequence: seek, truncated: seek !== sequence };
        }
        seek = row.globalSequence;
      }
    }
    return { sequence: head, truncated: true };
  }

  cursor(filter: MilestoneFilter, sequence: number): string {
    const iv = randomBytes(CURSOR_IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", this.#key(), iv);
    cipher.setAAD(cursorBinding(filter));
    const position = Buffer.alloc(8);
    position.writeBigUInt64BE(BigInt(sequence));
    const ciphertext = Buffer.concat([cipher.update(position), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
  }

  #readCursor(filter: MilestoneFilter, cursor: string): number | undefined {
    const bytes = Buffer.from(cursor, "base64url");
    if (bytes.length !== CURSOR_IV_BYTES + CURSOR_TAG_BYTES + 8) return undefined;
    const key = this.#key();
    try {
      const tagEnd = CURSOR_IV_BYTES + CURSOR_TAG_BYTES;
      const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, CURSOR_IV_BYTES));
      decipher.setAuthTag(bytes.subarray(CURSOR_IV_BYTES, tagEnd));
      decipher.setAAD(cursorBinding(filter));
      const plaintext = Buffer.concat([decipher.update(bytes.subarray(tagEnd)), decipher.final()]);
      const sequence = Number(plaintext.readBigUInt64BE());
      return Number.isSafeInteger(sequence) ? sequence : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Bounded work per call, including when unrelated threads fill the journal.
   * One row can stand for several events; they are returned together, so a
   * cursor never lands inside a row. `resume` is where to read from after
   * each event. `seen` holds the ids a subscription already delivered, since
   * a folderless attempt repeats its answered questions on every later row.
   */
  batch(filter: MilestoneFilter, after: number, maxEvents: number, seen?: Set<string>) {
    const head = this.#journal.headSequence();
    if (head < after || head - after > MAX_REPLAY_ROWS) {
      return { entries: [], sequence: head, hasMore: false, truncated: true };
    }
    const entries: Array<{ readonly event: Milestone; readonly resume: number }> = [];
    const delivered = seen ?? new Set<string>();
    let sequence = after;
    for (const row of this.#journal.replay(
      decodeReplay({ afterSequence: after, limit: SCAN_LIMIT }),
    )) {
      const events = milestonesOf(filter, row, this.#earlier).filter(
        (event) => !delivered.has(event.eventId),
      );
      if (entries.length > 0 && entries.length + events.length > maxEvents) break;
      events.forEach((event, index) => {
        remember(delivered, event.eventId);
        entries.push({
          event,
          resume: index === events.length - 1 ? row.globalSequence : sequence,
        });
      });
      sequence = row.globalSequence;
      if (entries.length >= maxEvents) break;
    }
    if (sequence === after && sequence < head && entries.length === 0) {
      return { entries, sequence: head, hasMore: false, truncated: true };
    }
    return { entries, sequence, hasMore: sequence < head, truncated: false };
  }

  /** The rows of `row`'s aggregate just before it, oldest first. */
  readonly #earlier: EarlierRows = (row) => {
    const before = Number(row.aggregateVersion) - 1;
    const count = Math.min(before, FOLDERLESS_QUESTION_LOOKBACK);
    return count < 1
      ? []
      : this.#journal.replayAggregate({
          aggregateType: row.aggregateType,
          aggregateId: row.aggregateId,
          afterVersion: before - count,
          limit: count,
        });
  };

  onCommit(wake: () => void): () => void {
    return this.#journal.subscribeCommitted(wake);
  }
}

const MAX_SEEN = 1_024;

/**
 * A cursor names a journal row, never a place inside one, so a page that
 * starts at a row holding more events than `maxEvents` returns that row whole.
 */
const POLL_PAGE =
  "A poll returns at most maxEvents events, or every event of one journal row when that row alone holds more.";

function remember(seen: Set<string>, eventId: string): void {
  seen.add(eventId);
  if (seen.size <= MAX_SEEN) return;
  const [oldest] = seen;
  if (oldest !== undefined) seen.delete(oldest);
}

function cursorBinding(filter: MilestoneFilter): Buffer {
  return Buffer.from(JSON.stringify([filter.grantId, filter.name, filterBinding(filter)]));
}

interface Fact {
  readonly name: FactName;
  readonly threadId: string;
  /** What keeps the event id stable when later rows repeat the same fact. */
  readonly key: string;
  readonly data: JsonObject;
}

/**
 * A folderless attempt that ends while it asks drops its question from the row that
 * ends it, so that row's own aggregate is read back this far for the question
 * the attempt was waiting on. While an attempt waits it writes nothing, so its
 * waiting row sits just before the row that ends it.
 */
const FOLDERLESS_QUESTION_LOOKBACK = 64;
type EarlierRows = (row: EventEnvelope) => ReadonlyArray<EventEnvelope>;

function milestonesOf(
  filter: MilestoneFilter,
  row: EventEnvelope,
  earlier: EarlierRows,
): ReadonlyArray<Milestone> {
  const wanted = (name: FactName) =>
    filter.name === SEVERAL ? (filter.types?.includes(name) ?? true) : filter.name === name;
  const milestones: Array<Milestone> = [];
  // Only resolved input needs the earlier rows, so other subscriptions skip the read.
  const lookBack: EarlierRows = wanted("thread.input_resolved") ? earlier : () => [];
  for (const fact of factsOf(row, lookBack)) {
    if (!wanted(fact.name)) continue;
    if (filter.threadIds !== undefined && !filter.threadIds.includes(fact.threadId)) continue;
    if (!filter.readable(fact.threadId)) continue;
    // Providers can repeat the same settled state or request across journal writes.
    const eventId =
      "evt_" +
      createHash("sha256")
        .update(JSON.stringify([fact.name, fact.threadId, fact.key, fact.data]))
        .digest("base64url");
    milestones.push({
      eventId,
      name: filter.name,
      timestamp: row.occurredAt,
      data: {
        ...(filter.name === SEVERAL ? { type: fact.name } : {}),
        threadId: fact.threadId,
        ...fact.data,
      },
    });
  }
  return milestones;
}

function factsOf(row: EventEnvelope, earlier: EarlierRows): ReadonlyArray<Fact> {
  const facts: Array<Fact> = [];
  const notified = threadNotificationFactOf(row);
  if (notified !== undefined) {
    if (notified.input !== undefined) {
      facts.push({
        name: "thread.input_required",
        threadId: notified.threadId,
        key: notified.runId,
        data: notified.input,
      });
    }
    if (notified.kind === "completion" || notified.kind === "failure") {
      facts.push({
        name: "thread.turn_settled",
        threadId: notified.threadId,
        key: notified.runId,
        data: {
          turnId: notified.turnId ?? notified.runId,
          status: notified.kind === "completion" ? "completed" : "failed",
        },
      });
    }
  }
  facts.push(...stoppedAndResolvedOf(row, earlier), ...wakeOf(row));
  return facts;
}

const Id = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255));
const FolderlessAttempt = Schema.Struct({
  attempt: Schema.Struct({
    id: Id,
    turnId: Schema.optional(Id),
    threadId: Id,
    outcome: Schema.String,
    pendingQuestion: Schema.optional(Schema.Struct({ requestId: Id })),
    answeredQuestions: Schema.optional(Schema.Array(Schema.Struct({ requestId: Id }))),
  }),
});
const FolderTurn = Schema.Struct({
  threadId: Id,
  turnId: Id,
  status: Schema.String,
  carried: Schema.optional(Schema.Literal(true)),
});
const WorkRequest = Schema.Struct({
  kind: Schema.String,
  request: Schema.Struct({
    requestId: Id,
    threadId: Id,
    detail: Schema.Struct({ kind: Schema.String }),
  }),
});
const CheckoutRuntimeWork = Schema.Struct({
  work: Schema.Struct({ id: Id, threadId: Id, kind: Schema.String, state: Schema.String }),
});
const CodeOperation = Schema.Struct({
  threadId: Id,
  event: Schema.Union([
    Schema.Struct({
      kind: Schema.Literals(["approval-answered", "owner-approval-settled"]),
      approvalId: Id,
    }),
    Schema.Struct({
      kind: Schema.Literal("input-settled"),
      ask: Schema.Literals(["question", "approval"]),
      requestId: Id,
    }),
  ]),
});
// The harness journals a settled ask under its own id field, not the `id` its
// asked row carries.
const HarnessApprovalSettled = Schema.Struct({ approvalId: Id });
const HarnessQuestionSettled = Schema.Struct({ questionId: Id });
// A worker's request its coordinator answered never asked for the person's input.
const EscalationSettled = Schema.Struct({ escalationId: Id, asked: Schema.Literal("person") });
const WatchSignalKind = Schema.Literals(
  Object.keys(WAKE_SIGNALS) as [WakeSignal, ...ReadonlyArray<WakeSignal>],
);
const WatchWoke = Schema.Struct({
  threadId: Id,
  target: Schema.Struct({ repositoryOwner: Id, repositoryName: Id, number: Schema.Number }),
  change: Schema.Struct({
    kind: Schema.Literal("woke"),
    headSha: Id,
    wake: Schema.Number,
    signals: Schema.Array(Schema.Struct({ kind: WatchSignalKind })),
    // A refused or unmarked wake started nothing in the thread, so it is not
    // a wake an outside client hears of.
    result: Schema.Literal("started"),
  }),
});
const WakeupFired = Schema.Struct({
  change: Schema.Literal("fired"),
  wakeup: Schema.Struct({
    id: Id,
    threadId: Id,
    schedule: Schema.Struct({
      kind: Schema.Literal("pull-request-merged"),
      repository: Id,
      number: Schema.Number,
    }),
  }),
});

function read<A, I>(schema: Schema.Codec<A, I>, value: unknown): A | undefined {
  return Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value));
}

/** `key` is the attempt for Chat, whose retry runs the same turn again and may stop again. */
function stopped(
  threadId: string,
  turnId: string,
  reason: "interrupted" | "cancelled",
  key: string = turnId,
): Fact {
  return { name: "thread.turn_stopped", threadId, key, data: { turnId, reason } };
}

function resolved(threadId: string, requestId: string, kind: "question" | "approval"): Fact {
  return { name: "thread.input_resolved", threadId, key: requestId, data: { requestId, kind } };
}

/** A stopped turn and the asks that stopped waiting, from the rows that record them. */
function stoppedAndResolvedOf(row: EventEnvelope, earlier: EarlierRows): ReadonlyArray<Fact> {
  switch (row.eventName) {
    case "thread.text.attempt-updated@1": {
      const attempt = read(FolderlessAttempt, row.payload)?.attempt;
      if (attempt === undefined) return [];
      const facts: Array<Fact> = (attempt.answeredQuestions ?? []).map((question) =>
        resolved(attempt.threadId, question.requestId, "question"),
      );
      // An attempt that ends while it still asks leaves the question unanswered.
      if (FOLDERLESS_ENDED.includes(attempt.outcome)) {
        const left = questionLeftOpen(attempt.id, earlier(row));
        // An answer whose own row was never written still ends up listed here.
        const answered = (attempt.answeredQuestions ?? []).some(
          (question) => question.requestId === left,
        );
        if (left !== undefined && !answered) {
          facts.push(resolved(attempt.threadId, left, "question"));
        }
      }
      if (attempt.outcome === "interrupted" || attempt.outcome === "cancelled") {
        facts.push(
          stopped(attempt.threadId, attempt.turnId ?? attempt.id, attempt.outcome, attempt.id),
        );
      }
      return facts;
    }
    case "thread.folder.turn-updated@1": {
      const turn = read(FolderTurn, row.payload);
      // A fork's copy of a source turn stopped nowhere.
      return turn === undefined || turn.carried === true || turn.status !== "cancelled"
        ? []
        : [stopped(turn.threadId, turn.turnId, "cancelled")];
    }
    case "thread.folder.request-recorded@1": {
      const frame = read(WorkRequest, row.payload);
      if (
        frame === undefined ||
        !["resolved", "cancelled", "interrupted", "expired"].includes(frame.kind)
      )
        return [];
      const kind = frame.request.detail.kind;
      return kind === "approval" || kind === "user-input"
        ? [
            resolved(
              frame.request.threadId,
              frame.request.requestId,
              kind === "approval" ? "approval" : "question",
            ),
          ]
        : [];
    }
    case "thread.checkout.runtime-work-updated@1": {
      const work = read(CheckoutRuntimeWork, row.payload)?.work;
      return work === undefined || work.kind !== "provider-turn" || work.state !== "interrupted"
        ? []
        : [stopped(work.threadId, work.id, "interrupted")];
    }
    case "thread.checkout.operation-event-recorded@1": {
      const frame = read(CodeOperation, row.payload);
      if (frame === undefined) return [];
      return frame.event.kind === "input-settled"
        ? [resolved(frame.threadId, frame.event.requestId, frame.event.ask)]
        : [resolved(frame.threadId, frame.event.approvalId, "approval")];
    }
    // The harness session aggregate is keyed by its thread.
    case "native-harness-approval-settled@1": {
      const settled = read(HarnessApprovalSettled, row.payload);
      return settled === undefined
        ? []
        : [resolved(row.aggregateId, settled.approvalId, "approval")];
    }
    case "native-harness-question-settled@1": {
      const settled = read(HarnessQuestionSettled, row.payload);
      return settled === undefined
        ? []
        : [resolved(row.aggregateId, settled.questionId, "question")];
    }
    case COORDINATOR_ESCALATION_EVENT_NAMES.settled: {
      const settled = read(EscalationSettled, row.payload);
      return settled === undefined
        ? []
        : [resolved(row.aggregateId, settled.escalationId, "question")];
    }
    default:
      return [];
  }
}

const FOLDERLESS_ENDED: ReadonlyArray<string> = ["completed", "failed", "cancelled", "interrupted"];

/** The question an attempt's newest earlier row still waited on, if any. */
function questionLeftOpen(
  attemptId: string,
  rows: ReadonlyArray<EventEnvelope>,
): string | undefined {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row?.eventName !== "thread.text.attempt-updated@1") continue;
    const attempt = read(FolderlessAttempt, row.payload)?.attempt;
    if (attempt?.id === attemptId) return attempt.pendingQuestion?.requestId;
  }
  return undefined;
}

/** A pull request watch's wake, or a wake-up that waited for a merge. */
function wakeOf(row: EventEnvelope): ReadonlyArray<Fact> {
  if (row.eventName === "checkout.project-pull-request-watch-recorded@1") {
    const watch = read(WatchWoke, row.payload);
    if (watch === undefined) return [];
    const repository = `${watch.target.repositoryOwner}/${watch.target.repositoryName}`;
    const signals = [...new Set(watch.change.signals.map((signal) => signal.kind))];
    return [
      wake(
        watch.threadId,
        `${watch.change.headSha}:${String(watch.change.wake)}`,
        repository,
        watch.target.number,
        signals,
      ),
    ];
  }
  if (row.eventName === THREAD_WAKEUP_CHANGED_V2) {
    const fired = read(ThreadWakeupChangedV2, row.payload);
    if (fired?.change !== "fired") return [];
    const { threadId, id, schedule } = fired.wakeup;
    return [wake(threadId, id, schedule.repository, schedule.number, ["merged"], "!")];
  }
  if (row.eventName === THREAD_WAKEUP_CHANGED) {
    const fired = read(WakeupFired, row.payload);
    if (fired === undefined) return [];
    const { wakeup } = fired;
    return [
      wake(wakeup.threadId, wakeup.id, wakeup.schedule.repository, wakeup.schedule.number, [
        "merged",
      ]),
    ];
  }
  return [];
}

function wake(
  threadId: string,
  key: string,
  repository: string,
  number: number,
  signals: ReadonlyArray<WakeSignal>,
  marker: "#" | "!" = "#",
): Fact {
  return {
    name: "thread.pull_request_wake",
    threadId,
    key,
    data: {
      repository,
      number,
      signals,
      summary: wakeSummary(repository, number, signals, marker),
    },
  };
}

/**
 * One sentence Octant writes from closed values only: the journal keeps no
 * forge text, so nothing a pull request's author wrote can reach a client.
 */
export function wakeSummary(
  repository: string,
  number: number,
  signals: ReadonlyArray<WakeSignal>,
  marker: "#" | "!" = "#",
): string {
  const words = signals.map((signal) => WAKE_SIGNALS[signal]);
  const last = words.pop();
  const list =
    last === undefined
      ? "it changed"
      : words.length === 0
        ? last
        : `${words.join(", ")} and ${last}`;
  return `${repository}${marker}${String(number)}: ${list}.`;
}
