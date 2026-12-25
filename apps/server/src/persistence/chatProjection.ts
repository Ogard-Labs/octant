import {
  decodeChatAttempt,
  decodeChatAttemptResponseAppended,
  decodeChatAttemptToolStepChanged,
  decodeChatAttemptUpdated,
  decodeChatAttachment,
  decodeChatCitation,
  decodeChatContentBody,
  decodeChatAttachmentUpdated,
  decodeChatDeleted,
  decodeChatDeletionRequested,
  decodeChatCitationRecorded,
  decodeChatSettings,
  decodeChatSettingsUpdated,
  decodeChatThread,
  decodeChatNavigationThread,
  decodeChatThreadCreated,
  decodeChatThreadId,
  decodeChatThreadRewound,
  decodeChatThreadUpdated,
  decodeChatThreadView,
  decodeChatThreadWindow,
  decodeChatTurn,
  decodeChatTurnCreated,
  decodeChatTurnId,
  decodeChatTurnLoopNoticed,
  decodeChatTurnLoopStopped,
  decodeChatTurnStallNoticed,
  decodeChatTurnRouteDecided,
  decodeChatTurnRouteDecision,
  decodeContextSubjectRef,
  decodeThreadFollowUpUpdated,
  decodeThreadWorkUpdated,
  MAX_CHAT_TRANSCRIPT_SEARCH_HITS,
  ThreadFollowUp as ThreadFollowUpSchema,
  ThreadWorkItem as ThreadWorkItemSchema,
  type ChatAttempt,
  type ChatAttachmentId,
  type ChatSettings,
  type ChatNavigationThread,
  type ChatThread,
  type ChatThreadId,
  type ChatThreadView,
  type ChatThreadWindow,
  type ChatTurnId,
  type ChatTranscriptSearchHit,
  type ChatTurn,
  type ChatTurnRouteDecision,
  type EventEnvelope,
  type ThreadFollowUp,
  type ThreadUsageLimited,
} from "@octant/contracts";
import { AggregateId as AggregateIdSchema } from "@octant/contracts";
import type { AggregateVersion } from "@octant/contracts/events";
import type { ThreadWorkList } from "@octant/domain/thread-work-policy";
import { resolveChatMessageParts } from "@octant/domain/chat-message-parts";
import { activeChatTurns } from "@octant/domain/chat-policy";
import { currentUsageLimitStop, limitedThreadFact } from "@octant/domain";
import { Schema } from "effect";
import type { ArchivedThreadsPosition } from "../archivedThreadsPage";
import { archivePageSql } from "./archivedThreads";
import type { Projection } from "./projection";
import {
  assertChatProjectionSchema,
  CHAT_PROJECTION_SCHEMA_VERSION,
  CHAT_SETTINGS_KEY,
  type ChatContentRole,
  type PendingChatPurge,
  type ProjectedChatContent,
} from "./chatPersistenceSchema";
import {
  AGENT_RESULT_STEERED,
  AGENT_RESULT_STEERING_AGGREGATE_TYPE,
  agentResultSteeredFrom,
  withAgentResultSteered,
} from "../agentRun/agentResultSteeredRecord";
import {
  HELPER_QUESTION_STEERED,
  HELPER_QUESTION_STEERING_AGGREGATE_TYPE,
  helperQuestionSteeredFrom,
  withHelperQuestionSteered,
} from "../agentRun/helperQuestionSteeredRecord";
import {
  THREAD_MESSAGE_STEERED,
  THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
  threadMessageSteeredFrom,
  withThreadMessageSteered,
} from "../messageQueue/threadMessageSteeredRecord";
import { purgeAgentRunSubjectContent } from "./agentRunContentStore";
import { purgeThreadToolCallRecords } from "./threadToolCallRecordStore";
import { purgeThreadConnectorApps } from "./threadConnectorAppStore";
import { purgeContextSubjectContent } from "./contextProjection";
import type { SqliteConnection, SqliteStatement } from "./sqlitePort";
import { keptRowsOf } from "./keptRows";
import { decodeUsageResumeRow, readUsageResumeState } from "./usageResumeProjection";
import {
  clipTranscriptSearchSnippet,
  escapeLikePattern,
  normalizeSearchText,
} from "./transcriptSearchText";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateIdSchema);
const decodeThreadWorkItem = Schema.decodeUnknownSync(ThreadWorkItemSchema);
const decodeThreadFollowUp = Schema.decodeUnknownSync(ThreadFollowUpSchema);

/**
 * Aggregate type for the immutable per-turn multi-model route decision.
 * Keyed by turnId (not threadId) since it decides once for that
 * turn's entire lifetime, independent of the thread's own version.
 */
export const CHAT_TURN_ROUTE_AGGREGATE_TYPE = "chat-turn-route";

export const CHAT_SETTINGS_AGGREGATE_ID = decodeAggregateId("00000000-0000-4000-8000-000000000010");

export interface ProjectedChatSettings {
  readonly settings: ChatSettings;
  readonly aggregateVersion: number;
}

const chatEventNames = new Set([
  "chat.settings-updated@1",
  "chat.thread-created@1",
  "chat.thread-updated@1",
  "chat.thread-rewound@1",
  "chat.turn-created@1",
  "chat.attempt-updated@1",
  "chat.attempt-response-appended@1",
  "chat.attempt-tool-step@1",
  "chat.turn-loop-noticed@1",
  "chat.turn-loop-stopped@1",
  "chat.turn-stall-noticed@1",
  "chat.turn-route-decided@1",
  "chat.attachment-updated@1",
  "chat.citation-recorded@1",
  "thread.work-updated@1",
  "thread.follow-up-updated@1",
  "chat.deletion-requested@1",
  "chat.deleted@1",
  AGENT_RESULT_STEERED,
  HELPER_QUESTION_STEERED,
  THREAD_MESSAGE_STEERED,
]);

export class ChatProjection implements Projection {
  readonly name = "chat";
  readonly dependencies: ReadonlyArray<string> = ["aggregate-heads"];

  reset(connection: SqliteConnection): void {
    connection.exec(`
      DELETE FROM chat_purge_projection;
      DELETE FROM thread_follow_up_projection;
      DELETE FROM thread_work_item_projection;
      DELETE FROM chat_transcript_search_projection;
      DELETE FROM chat_search_projection;
      DELETE FROM chat_citation_projection;
      DELETE FROM chat_attachment_projection;
      DELETE FROM chat_turn_route_projection;
      DELETE FROM chat_streamed_response_projection;
      DELETE FROM chat_attempt_projection;
      DELETE FROM chat_turn_projection;
      DELETE FROM chat_thread_projection;
      DELETE FROM chat_settings_projection;
    `);
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    if (!chatEventNames.has(event.eventName)) return;
    assertEnvelope(event.eventVersion === 1);

    switch (event.eventName) {
      case "chat.settings-updated@1":
        this.#applySettings(connection, event);
        return;
      case "chat.thread-created@1":
        this.#applyThreadCreated(connection, event);
        return;
      case "chat.thread-updated@1":
        this.#applyThreadUpdated(connection, event);
        return;
      case "chat.thread-rewound@1":
        this.#applyThreadRewound(connection, event);
        return;
      case "chat.turn-created@1":
        this.#applyTurnCreated(connection, event);
        return;
      case "chat.attempt-updated@1":
        this.#applyAttemptUpdated(connection, event);
        return;
      case "chat.attempt-response-appended@1":
        this.#applyAttemptResponseAppended(connection, event);
        return;
      case "chat.attempt-tool-step@1":
        this.#applyAttemptToolStep(connection, event);
        return;
      case "chat.turn-loop-noticed@1":
        this.#applyTurnLoopNotice(connection, event, "noticed");
        return;
      case "chat.turn-loop-stopped@1":
        this.#applyTurnLoopNotice(connection, event, "stopped");
        return;
      case "chat.turn-stall-noticed@1":
        this.#applyTurnStallNotice(connection, event);
        return;
      case "chat.turn-route-decided@1":
        this.#applyTurnRouteDecided(connection, event);
        return;
      case "chat.attachment-updated@1":
        this.#applyAttachmentUpdated(connection, event);
        return;
      case "chat.citation-recorded@1":
        this.#applyCitationRecorded(connection, event);
        return;
      case "thread.work-updated@1":
        this.#applyWorkUpdated(connection, event);
        return;
      case "thread.follow-up-updated@1":
        this.#applyFollowUpUpdated(connection, event);
        return;
      case "chat.deletion-requested@1":
        this.#applyDeletionRequested(connection, event);
        return;
      case "chat.deleted@1":
        this.#applyDeleted(connection, event);
        return;
      case AGENT_RESULT_STEERED:
        this.#applyAgentResultSteered(connection, event);
        return;
      case HELPER_QUESTION_STEERED:
        this.#applyHelperQuestionSteered(connection, event);
        return;
      case THREAD_MESSAGE_STEERED:
        this.#applyThreadMessageSteered(connection, event);
        return;
    }
  }

  /**
   * A finished child's result the host steered into a running Chat turn. The
   * record is its own aggregate and names the turn, so the turn row takes it
   * without its version moving; a record for another mode's thread names no
   * Chat turn and changes nothing, and replay finds the delivery already shown.
   */
  #applyAgentResultSteered(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === AGENT_RESULT_STEERING_AGGREGATE_TYPE);
    const record = agentResultSteeredFrom(event);
    if (record === undefined) return;
    const row = connection
      .prepare("SELECT turn_json FROM chat_turn_projection WHERE turn_id = ? AND thread_id = ?")
      .get(record.turnKey, String(record.threadId)) as { readonly turn_json: string } | undefined;
    if (row === undefined) return;
    const turn = decodeChatTurn(JSON.parse(row.turn_json));
    const steeredResults = withAgentResultSteered(turn.steeredResults, record);
    if (steeredResults === turn.steeredResults) return;
    connection
      .prepare(
        "UPDATE chat_turn_projection SET turn_json = ?, last_sequence = ? WHERE turn_id = ? AND thread_id = ?",
      )
      .run(
        JSON.stringify({ ...turn, steeredResults }),
        event.globalSequence,
        record.turnKey,
        String(record.threadId),
      );
  }

  /** A helper's question steered into a running Chat turn, kept as a steered result is. */
  #applyHelperQuestionSteered(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === HELPER_QUESTION_STEERING_AGGREGATE_TYPE);
    const record = helperQuestionSteeredFrom(event);
    if (record === undefined) return;
    const row = connection
      .prepare("SELECT turn_json FROM chat_turn_projection WHERE turn_id = ? AND thread_id = ?")
      .get(record.turnKey, String(record.threadId)) as { readonly turn_json: string } | undefined;
    if (row === undefined) return;
    const turn = decodeChatTurn(JSON.parse(row.turn_json));
    const steeredQuestions = withHelperQuestionSteered(turn.steeredQuestions, record);
    if (steeredQuestions === turn.steeredQuestions) return;
    connection
      .prepare(
        "UPDATE chat_turn_projection SET turn_json = ?, last_sequence = ? WHERE turn_id = ? AND thread_id = ?",
      )
      .run(
        JSON.stringify({ ...turn, steeredQuestions }),
        event.globalSequence,
        record.turnKey,
        String(record.threadId),
      );
  }

  /**
   * A message the person sent into a running Chat turn. Work and Code records
   * share the event and name no Chat turn, so they change nothing here.
   */
  #applyThreadMessageSteered(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === THREAD_MESSAGE_STEERING_AGGREGATE_TYPE);
    const record = threadMessageSteeredFrom(event);
    if (record === undefined || record.mode !== "chat") return;
    const row = connection
      .prepare("SELECT turn_json FROM chat_turn_projection WHERE turn_id = ? AND thread_id = ?")
      .get(record.turnKey, String(record.threadId)) as { readonly turn_json: string } | undefined;
    if (row === undefined) return;
    const turn = decodeChatTurn(JSON.parse(row.turn_json));
    const steeredMessages = withThreadMessageSteered(turn.steeredMessages, record);
    if (steeredMessages === turn.steeredMessages) return;
    connection
      .prepare(
        "UPDATE chat_turn_projection SET turn_json = ?, last_sequence = ? WHERE turn_id = ? AND thread_id = ?",
      )
      .run(
        JSON.stringify({ ...turn, steeredMessages }),
        event.globalSequence,
        record.turnKey,
        String(record.threadId),
      );
  }

  #applySettings(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(
      event.aggregateType === "chat-settings" && event.aggregateId === CHAT_SETTINGS_AGGREGATE_ID,
    );
    const settings = decodeProjection(() => decodeChatSettingsUpdated(event.payload).settings);
    upsertSettings(connection).run(
      CHAT_SETTINGS_KEY,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(settings),
      event.aggregateVersion,
    );
  }

  #applyThreadCreated(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const thread = decodeProjection(() => decodeChatThreadCreated(event.payload).thread);
    assertEnvelope(String(thread.id) === String(event.aggregateId));
    this.#upsertThread(connection, thread, event.aggregateVersion, event.globalSequence, true);
    upsertSearch(connection).run(
      thread.id,
      CHAT_PROJECTION_SCHEMA_VERSION,
      normalizeSearchText(thread.title),
      thread.updatedAt,
      event.globalSequence,
    );
  }

  #applyThreadUpdated(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const thread = decodeProjection(() => decodeChatThreadUpdated(event.payload).thread);
    assertEnvelope(
      String(thread.id) === String(event.aggregateId) && thread.version === event.aggregateVersion,
    );
    this.#upsertThread(connection, thread, event.aggregateVersion, event.globalSequence);
    upsertSearch(connection).run(
      thread.id,
      CHAT_PROJECTION_SCHEMA_VERSION,
      normalizeSearchText(thread.title),
      thread.updatedAt,
      event.globalSequence,
    );
  }

  /**
   * A rewind removes turns from the active conversation. Their rows stay; each
   * is marked so every reader of the turn list leaves it out, and its text
   * leaves the transcript search, which finds only what the thread shows.
   * Replay marks the same rows again, and a turn already marked is not
   * rewritten, so the first rewind stays the record.
   */
  #applyThreadRewound(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const rewound = decodeProjection(() => decodeChatThreadRewound(event.payload));
    assertEnvelope(
      String(rewound.thread.id) === String(event.aggregateId) &&
        rewound.thread.version === event.aggregateVersion,
    );
    this.#upsertThread(connection, rewound.thread, event.aggregateVersion, event.globalSequence);
    upsertSearch(connection).run(
      rewound.thread.id,
      CHAT_PROJECTION_SCHEMA_VERSION,
      normalizeSearchText(rewound.thread.title),
      rewound.thread.updatedAt,
      event.globalSequence,
    );
    const marker = { rewindId: rewound.rewindId, rewoundAt: rewound.rewoundAt };
    for (const turnId of rewound.removedTurnIds) {
      const row = connection
        .prepare("SELECT turn_json FROM chat_turn_projection WHERE turn_id = ? AND thread_id = ?")
        .get(turnId, rewound.thread.id) as { readonly turn_json: string } | undefined;
      assertEnvelope(row !== undefined);
      const turn = decodeChatTurn(JSON.parse(row.turn_json));
      if (turn.rewound !== undefined) continue;
      const marked = { ...turn, rewound: marker };
      upsertTurn(connection).run(
        marked.id,
        marked.threadId,
        marked.sequence,
        CHAT_PROJECTION_SCHEMA_VERSION,
        JSON.stringify(marked),
        event.aggregateVersion,
        marked.createdAt,
        event.globalSequence,
      );
    }
    dropInactiveTranscriptSearch(connection, String(rewound.thread.id));
  }

  #applyTurnCreated(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const turn = decodeProjection(() => decodeChatTurnCreated(event.payload).turn);
    assertEnvelope(String(turn.threadId) === String(event.aggregateId));
    upsertTurn(connection).run(
      turn.id,
      turn.threadId,
      turn.sequence,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(turn),
      event.aggregateVersion,
      turn.createdAt,
      event.globalSequence,
    );
    for (const attempt of turn.attempts) {
      upsertAttempt(connection).run(
        attempt.id,
        turn.id,
        turn.threadId,
        CHAT_PROJECTION_SCHEMA_VERSION,
        JSON.stringify(attempt),
        event.aggregateVersion,
        event.globalSequence,
      );
    }
    indexTranscriptSearchForTurn(connection, turn, event.globalSequence, turn.createdAt);
    if (turn.supersedes !== undefined) {
      dropInactiveTranscriptSearch(connection, String(turn.threadId));
    }
  }

  #applyAttemptUpdated(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const attempt = decodeProjection(() => decodeChatAttemptUpdated(event.payload).attempt);
    assertEnvelope(String(attempt.threadId) === String(event.aggregateId));
    // The event's attempt supersedes the stored row, so what the index holds
    // is the stored row's references, read before this state replaces them.
    this.#projectAttempt(
      connection,
      attempt,
      readIndexedAttemptContentIds(connection, String(attempt.id)),
      event,
    );
    // Every whole attempt carries the references streamed before it, so the
    // rows that held them until now are folded in.
    connection
      .prepare(
        "DELETE FROM chat_streamed_response_projection WHERE attempt_id = ? AND last_sequence < ?",
      )
      .run(String(attempt.id), event.globalSequence);
  }

  /**
   * A streamed delta after the attempt turned `streaming`. The journal holds
   * only the reference the delta appended; the attempt row the first delta's
   * `attempt-updated` wrote supplies everything else.
   *
   * The reference goes into its own row rather than into the attempt row and
   * turn JSON: rewriting both per delta made each delta cost as much as the
   * reply so far, so 2,000 deltas took 21-30 s to project and a Stop's
   * commit waited behind them. Reads fold the rows onto the attempt; the next
   * whole attempt event carries the references and removes the rows.
   */
  #applyAttemptResponseAppended(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const appended = decodeProjection(() => decodeChatAttemptResponseAppended(event.payload));
    assertEnvelope(String(appended.threadId) === String(event.aggregateId));
    const owner = connection
      .prepare(`
        SELECT attempt.turn_id, attempt.thread_id, attempt.last_sequence,
               turn.sequence AS turn_sequence,
               json_type(turn.turn_json, '$.rewound') IS NOT NULL AS rewound
        FROM chat_attempt_projection AS attempt
        INNER JOIN chat_turn_projection AS turn ON turn.turn_id = attempt.turn_id
        WHERE attempt.attempt_id = ?
      `)
      .get(String(appended.attemptId)) as
      | {
          readonly turn_id: string;
          readonly thread_id: string;
          readonly last_sequence: number;
          readonly turn_sequence: number;
          readonly rewound: number;
        }
      | undefined;
    // Replay order guarantees the first delta's attempt-updated wrote this row.
    assertEnvelope(owner !== undefined);
    assertEnvelope(
      owner.turn_id === String(appended.turnId) && owner.thread_id === String(appended.threadId),
    );
    // A whole attempt journaled after this delta already carries its
    // reference, so a replayed delta must not add it a second time.
    if (owner.last_sequence >= event.globalSequence) return;
    const inserted = connection
      .prepare(`
        INSERT OR IGNORE INTO chat_streamed_response_projection (
          attempt_id, thread_id, content_id, response_ref_json, updated_at, last_sequence
        ) VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        String(appended.attemptId),
        String(appended.threadId),
        String(appended.responseRef.contentId),
        JSON.stringify(appended.responseRef),
        appended.updatedAt,
        event.globalSequence,
      );
    if (inserted.changes === 0) return;
    // A late delta for a turn an edit or rewind already replaced must not bring its text back.
    const turnPosition = { threadId: appended.threadId, sequence: owner.turn_sequence };
    if (owner.rewound === 0 && !isTurnReplacedByEdit(connection, turnPosition)) {
      upsertTranscriptSearchContent(connection, {
        contentId: String(appended.responseRef.contentId),
        turnId: owner.turn_id,
        threadId: owner.thread_id,
        lastSequence: event.globalSequence,
        updatedAt: appended.updatedAt,
      });
    }
  }

  /**
   * One tool step an attempt's tool event changed. The journal holds only
   * that step; the attempt row supplies everything else, and takes the step
   * in by its tool call id.
   *
   * The references streamed since the attempt's last whole event stay in
   * their own rows: this event carries none, so nothing is folded in. The
   * transcript search index holds reply text, never a tool step, and is left
   * alone.
   */
  #applyAttemptToolStep(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const changed = decodeProjection(() => decodeChatAttemptToolStepChanged(event.payload));
    assertEnvelope(String(changed.threadId) === String(event.aggregateId));
    const row = connection
      .prepare(
        "SELECT attempt_json, last_sequence FROM chat_attempt_projection WHERE attempt_id = ?",
      )
      .get(String(changed.attemptId)) as
      | { readonly attempt_json: string; readonly last_sequence: number }
      | undefined;
    // Replay order guarantees an attempt-updated wrote this row first.
    assertEnvelope(row !== undefined);
    // A whole attempt journaled after this step already carries it.
    if (row.last_sequence >= event.globalSequence) return;
    const attempt = decodeProjection(() => decodeChatAttempt(JSON.parse(row.attempt_json)));
    assertEnvelope(
      String(attempt.turnId) === String(changed.turnId) &&
        String(attempt.threadId) === String(changed.threadId),
    );
    const steps = (attempt.toolSteps ?? []).slice();
    if (changed.toolStep !== undefined) {
      const toolCallId = changed.toolStep.toolCallId;
      const index = steps.findIndex((step) => step.toolCallId === toolCallId);
      if (index === -1) steps.push(changed.toolStep);
      else steps[index] = changed.toolStep;
    }
    this.#storeAttempt(
      connection,
      {
        ...attempt,
        ...(steps.length === 0 ? {} : { toolSteps: steps }),
        ...(changed.toolStepsTruncated === true ? { toolStepsTruncated: true } : {}),
        ...(changed.toolStepsSkipped === undefined
          ? {}
          : { toolStepsSkipped: changed.toolStepsSkipped }),
        ...(changed.reasoningMs === undefined ? {} : { reasoningMs: changed.reasoningMs }),
        updatedAt: changed.updatedAt,
      },
      event,
    );
  }

  #applyTurnLoopNotice(
    connection: SqliteConnection,
    event: EventEnvelope,
    outcome: "noticed" | "stopped",
  ): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const recorded = decodeProjection(() =>
      outcome === "noticed"
        ? decodeChatTurnLoopNoticed(event.payload)
        : decodeChatTurnLoopStopped(event.payload),
    );
    assertEnvelope(String(recorded.threadId) === String(event.aggregateId));
    const row = connection
      .prepare(
        "SELECT attempt_json, last_sequence FROM chat_attempt_projection WHERE attempt_id = ?",
      )
      .get(String(recorded.attemptId)) as
      | { readonly attempt_json: string; readonly last_sequence: number }
      | undefined;
    assertEnvelope(row !== undefined);
    if (row.last_sequence >= event.globalSequence) return;
    const attempt = decodeProjection(() => decodeChatAttempt(JSON.parse(row.attempt_json)));
    assertEnvelope(
      String(attempt.turnId) === String(recorded.turnId) &&
        String(attempt.threadId) === String(recorded.threadId),
    );
    this.#storeAttempt(
      connection,
      {
        ...attempt,
        loopNotice: {
          kind: recorded.kind,
          toolName: recorded.toolName,
          count: recorded.count,
          occurredAt: recorded.occurredAt,
        },
        updatedAt: recorded.occurredAt,
      },
      event,
    );
  }

  #applyTurnStallNotice(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const recorded = decodeProjection(() => decodeChatTurnStallNoticed(event.payload));
    assertEnvelope(String(recorded.threadId) === String(event.aggregateId));
    const row = connection
      .prepare(
        "SELECT attempt_json, last_sequence FROM chat_attempt_projection WHERE attempt_id = ?",
      )
      .get(String(recorded.attemptId)) as
      | { readonly attempt_json: string; readonly last_sequence: number }
      | undefined;
    assertEnvelope(row !== undefined);
    if (row.last_sequence >= event.globalSequence) return;
    const attempt = decodeProjection(() => decodeChatAttempt(JSON.parse(row.attempt_json)));
    assertEnvelope(
      String(attempt.turnId) === String(recorded.turnId) &&
        String(attempt.threadId) === String(recorded.threadId),
    );
    this.#storeAttempt(
      connection,
      {
        ...attempt,
        stallNotice: {
          kind: "turn-stall-noticed",
          idleMs: recorded.idleMs,
          occurredAt: recorded.occurredAt,
        },
        updatedAt: recorded.occurredAt,
      },
      event,
    );
  }

  #projectAttempt(
    connection: SqliteConnection,
    attempt: ChatAttempt,
    indexedContentIds: ReadonlySet<string>,
    event: EventEnvelope,
  ): void {
    const updatedTurn = this.#storeAttempt(connection, attempt, event);
    if (updatedTurn === undefined) return;
    // A late attempt for a turn an edit already replaced must not bring its text back.
    if (updatedTurn.rewound === undefined && !isTurnReplacedByEdit(connection, updatedTurn)) {
      indexTranscriptSearchForAttempt(connection, updatedTurn, attempt, indexedContentIds, {
        lastSequence: event.globalSequence,
        updatedAt: attempt.updatedAt,
      });
    }
  }

  /** Writes the attempt's row and its copy on its turn; answers the turn, if it is projected. */
  #storeAttempt(
    connection: SqliteConnection,
    attempt: ChatAttempt,
    event: EventEnvelope,
  ): ChatTurn | undefined {
    upsertAttempt(connection).run(
      attempt.id,
      attempt.turnId,
      attempt.threadId,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(attempt),
      event.aggregateVersion,
      event.globalSequence,
    );
    const turnRow = connection
      .prepare("SELECT turn_json FROM chat_turn_projection WHERE turn_id = ?")
      .get(attempt.turnId) as { readonly turn_json: string } | undefined;
    if (turnRow === undefined) return undefined;
    const turn = decodeChatTurn(JSON.parse(turnRow.turn_json));
    const hasAttempt = turn.attempts.some((existing) => String(existing.id) === String(attempt.id));
    const attempts = hasAttempt
      ? turn.attempts.map((existing) =>
          String(existing.id) === String(attempt.id) ? attempt : existing,
        )
      : [...turn.attempts, attempt];
    const updatedTurn = { ...turn, attempts };
    upsertTurn(connection).run(
      updatedTurn.id,
      updatedTurn.threadId,
      updatedTurn.sequence,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(updatedTurn),
      event.aggregateVersion,
      updatedTurn.createdAt,
      event.globalSequence,
    );
    return updatedTurn;
  }

  #applyTurnRouteDecided(connection: SqliteConnection, event: EventEnvelope): void {
    const decision = decodeProjection(() => decodeChatTurnRouteDecided(event.payload).decision);
    // A waiting decision owns its per-turn aggregate because no parent turn
    // exists.  A selected decision is appended with chat.turn-created in the
    // parent thread aggregate so the executable turn and its immutable route
    // receipt are one transaction.
    assertEnvelope(
      (event.aggregateType === CHAT_TURN_ROUTE_AGGREGATE_TYPE &&
        String(decision.turnId) === String(event.aggregateId)) ||
        (event.aggregateType === "chat-thread" &&
          String(decision.threadId) === String(event.aggregateId)),
    );
    upsertTurnRouteDecision(connection).run(
      decision.turnId,
      decision.threadId,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(decision),
      event.aggregateVersion,
      decision.decidedAt,
      event.globalSequence,
    );
  }

  #applyAttachmentUpdated(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const attachment = decodeProjection(
      () => decodeChatAttachmentUpdated(event.payload).attachment,
    );
    assertEnvelope(String(attachment.threadId) === String(event.aggregateId));
    upsertAttachment(connection).run(
      attachment.id,
      attachment.threadId,
      attachment.turnId ?? null,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(attachment),
      event.aggregateVersion,
      event.globalSequence,
    );
  }

  #applyCitationRecorded(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const citation = decodeProjection(() => decodeChatCitationRecorded(event.payload).citation);
    assertEnvelope(String(citation.threadId) === String(event.aggregateId));
    upsertCitation(connection).run(
      citation.citationId,
      citation.threadId,
      citation.turnId,
      citation.attemptId,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(citation),
      event.aggregateVersion,
      event.globalSequence,
    );
  }

  #applyWorkUpdated(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "thread-work-list");
    const workItem = decodeProjection(() => decodeThreadWorkUpdated(event.payload).workItem);
    assertEnvelope(String(workItem.threadId) === String(event.aggregateId));
    upsertWorkItem(connection).run(
      workItem.threadId,
      workItem.id,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(workItem),
      event.aggregateVersion,
      event.globalSequence,
    );
  }

  #applyFollowUpUpdated(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "thread-follow-up");
    const followUp = decodeProjection(() => decodeThreadFollowUpUpdated(event.payload).followUp);
    assertEnvelope(String(followUp.threadId) === String(event.aggregateId));
    upsertFollowUp(connection).run(
      followUp.threadId,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(followUp),
      followUp.state,
      event.aggregateVersion,
      event.globalSequence,
    );
  }

  #applyDeletionRequested(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const payload = decodeProjection(() => decodeChatDeletionRequested(event.payload));
    assertEnvelope(String(payload.threadId) === String(event.aggregateId));
    const thread = readRawThread(connection, payload.threadId);
    if (thread === undefined) return;
    const deleting = decodeChatThread({
      ...thread,
      lifecycle: "deleting",
      version: event.aggregateVersion,
      updatedAt: payload.requestedAt,
    });
    this.#upsertThread(connection, deleting, event.aggregateVersion, event.globalSequence);
    upsertPurge(connection).run(
      payload.threadId,
      "pending",
      payload.requestedAt,
      null,
      event.globalSequence,
    );
  }

  #applyDeleted(connection: SqliteConnection, event: EventEnvelope): void {
    assertEnvelope(event.aggregateType === "chat-thread");
    const payload = decodeProjection(() => decodeChatDeleted(event.payload));
    assertEnvelope(String(payload.threadId) === String(event.aggregateId));
    const thread = readRawThread(connection, payload.threadId);
    if (thread !== undefined) {
      const deleted = decodeChatThread({
        ...thread,
        lifecycle: "deleted",
        version: event.aggregateVersion,
        updatedAt: payload.deletedAt,
      });
      this.#upsertThread(connection, deleted, event.aggregateVersion, event.globalSequence);
    }
    purgeThreadContent(connection, payload.threadId);
    upsertPurge(connection).run(
      payload.threadId,
      "completed",
      payload.deletedAt,
      payload.deletedAt,
      event.globalSequence,
    );
  }

  #upsertThread(
    connection: SqliteConnection,
    thread: ChatThread,
    aggregateVersion: number,
    lastSequence: number,
    creating = false,
  ): void {
    // An update or a rewind carries a whole thread snapshot. Even an older
    // writer which omits the restriction must never turn it back into Chat
    // with tools. The same rule applies on replay and to a repeated create.
    const prior = readStoredThread(connection, thread.id);
    if (prior !== undefined) {
      assertEnvelope(
        prior.toolsOff === thread.toolsOff &&
          (prior.toolsOff !== true ||
            (prior.providerInstanceId === thread.providerInstanceId &&
              prior.modelId === thread.modelId &&
              prior.toolsOffEndpointDigest === thread.toolsOffEndpointDigest)),
      );
    } else if (thread.toolsOff === true) {
      assertEnvelope(creating && aggregateVersion === 1 && thread.version === 1);
    }
    upsertThread(connection).run(
      thread.id,
      thread.projectId ?? null,
      thread.lifecycle,
      CHAT_PROJECTION_SCHEMA_VERSION,
      JSON.stringify(thread),
      aggregateVersion,
      thread.updatedAt,
      lastSequence,
    );
  }
}

export function writeChatContent(
  connection: SqliteConnection,
  input: {
    readonly contentId: string;
    readonly threadId: string;
    readonly role: ChatContentRole;
    readonly body: string;
    readonly digest: string;
    readonly byteLength: number;
  },
): void {
  connection
    .prepare(`
      INSERT INTO chat_content_store (
        content_id, thread_id, content_role, body_text, digest, byte_length
      ) VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(input.contentId, input.threadId, input.role, input.body, input.digest, input.byteLength);
}

export function purgeThreadContent(connection: SqliteConnection, threadId: string): void {
  connection.prepare("DELETE FROM chat_content_store WHERE thread_id = ?").run(threadId);
  const subject = decodeContextSubjectRef({
    aggregateType: "chat-thread",
    aggregateId: threadId,
  });
  // Compaction summaries are generated from this thread's own messages, so
  // their text is thread content and goes with it.
  purgeContextSubjectContent(connection, subject);
  // So are the parent-thread selection a child was admitted with and the reply
  // it produced about this conversation.
  purgeAgentRunSubjectContent(connection, subject);
  // And what the thread's tool calls were given and returned.
  purgeThreadToolCallRecords(connection, "chat", threadId);
  // And the apps its connector calls named, with their pages.
  purgeThreadConnectorApps(connection, "chat", threadId);
  connection.prepare("DELETE FROM chat_attachment_projection WHERE thread_id = ?").run(threadId);
  connection.prepare("DELETE FROM chat_citation_projection WHERE thread_id = ?").run(threadId);
  connection
    .prepare("DELETE FROM chat_transcript_search_projection WHERE thread_id = ?")
    .run(threadId);
  connection.prepare("DELETE FROM chat_search_projection WHERE thread_id = ?").run(threadId);
  connection.prepare("DELETE FROM thread_work_item_projection WHERE thread_id = ?").run(threadId);
  connection.prepare("DELETE FROM thread_follow_up_projection WHERE thread_id = ?").run(threadId);
  connection
    .prepare("DELETE FROM chat_streamed_response_projection WHERE thread_id = ?")
    .run(threadId);
  connection.prepare("DELETE FROM chat_attempt_projection WHERE thread_id = ?").run(threadId);
  connection.prepare("DELETE FROM chat_turn_projection WHERE thread_id = ?").run(threadId);
  connection.prepare("DELETE FROM chat_turn_route_projection WHERE thread_id = ?").run(threadId);
}

export function readChatSettings(connection: SqliteConnection): ProjectedChatSettings | undefined {
  const row = connection
    .prepare(`
      SELECT schema_version, settings_json, aggregate_version
      FROM chat_settings_projection
      WHERE projection_key = ?
    `)
    .get(CHAT_SETTINGS_KEY) as
    | {
        readonly schema_version: number;
        readonly settings_json: string;
        readonly aggregate_version: number;
      }
    | undefined;
  if (row === undefined) return undefined;
  assertChatProjectionSchema(row.schema_version);
  return {
    settings: decodeChatSettings(JSON.parse(row.settings_json)),
    aggregateVersion: row.aggregate_version,
  };
}

export function readChatThread(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ChatThread | undefined {
  return readRawThread(connection, threadId);
}

/**
 * The Chat threads with an attempt still queued or streaming, in the order
 * `readChatThreads` lists them. The start-time reaper reads only these: it
 * used to decode every thread view, about 150 ms at 6,000 threads, to find
 * the few a stopped host left running.
 */
export function readChatThreadIdsWithRunningAttempts(
  connection: SqliteConnection,
): ReadonlyArray<ChatThreadId> {
  const rows = connection
    .prepare(`
      SELECT t.thread_id
      FROM chat_thread_projection AS t
      WHERE t.lifecycle != 'deleted'
        AND t.thread_id IN (
          SELECT thread_id FROM chat_attempt_projection
          WHERE json_extract(attempt_json, '$.outcome') IN ('queued', 'streaming')
        )
      ORDER BY t.updated_at DESC, t.thread_id ASC
    `)
    .all() as ReadonlyArray<{ readonly thread_id: string }>;
  return rows.map((row) => decodeChatThreadId(row.thread_id));
}

/**
 * Bootstrap returns every visible active thread. An attachment or a resume
 * can advance the head without rewriting the thread row, so keep the row's
 * own version for decoding and read its command version in the same snapshot.
 */
export function readChatBootstrapThreads(
  connection: SqliteConnection,
  excludeIds: ReadonlyArray<string>,
): ReadonlyArray<ChatThread> {
  const rows = connection
    .prepare(`
      SELECT t.thread_id, t.aggregate_version, t.schema_version, t.thread_json,
             coalesce(h.aggregate_version, 0) AS head_version,
             r.resume_json AS ur_resume_json, r.status AS ur_status, r.detail AS ur_detail
      FROM chat_thread_projection AS t
      LEFT JOIN aggregate_heads AS h
        ON h.aggregate_type = 'chat-thread' AND h.aggregate_id = t.thread_id
      LEFT JOIN usage_resume_projection AS r
        ON r.aggregate_type = 'chat-thread' AND r.aggregate_id = t.thread_id
      WHERE t.lifecycle = 'active'
        AND t.thread_id NOT IN (SELECT value FROM json_each(?))
      ORDER BY t.updated_at DESC, t.thread_id ASC
    `)
    .all(JSON.stringify(excludeIds)) as ReadonlyArray<
    ListedChatThreadRow & { readonly head_version: AggregateVersion }
  >;
  return rows.map((row) => ({ ...listedChatThread(connection, row), version: row.head_version }));
}

export function readChatThreads(
  connection: SqliteConnection,
  options?: { readonly settledOnly: boolean },
): ReadonlyArray<ChatThread> {
  const rows = connection
    .prepare(`
      SELECT t.thread_id, t.aggregate_version, t.schema_version, t.thread_json,
             r.resume_json AS ur_resume_json, r.status AS ur_status, r.detail AS ur_detail
      FROM chat_thread_projection AS t
      LEFT JOIN usage_resume_projection AS r
        ON r.aggregate_type = 'chat-thread' AND r.aggregate_id = t.thread_id
      WHERE ${options?.settledOnly ? "t.lifecycle = 'active' AND json_extract(t.thread_json, '$.completedAt') IS NOT NULL" : "t.lifecycle != 'deleted'"}
      ORDER BY t.updated_at DESC, t.thread_id ASC
    `)
    .all() as ReadonlyArray<ListedChatThreadRow>;
  return rows.map((row) => listedChatThread(connection, row));
}

/**
 * One page of archived threads, newest first, for the Archive page. The page,
 * the cursor and hidden sidecars cut in SQL, as the navigation read cuts them,
 * so an archive of any size decodes only the rows it answers.
 */
export function readArchivedChatThreads(
  connection: SqliteConnection,
  options: {
    readonly excludeIds?: ReadonlyArray<string>;
    readonly excludeToolsOff?: boolean;
    /** Only rows older than this one, in the listing's order. */
    readonly before?: ArchivedThreadsPosition;
    /** Only one Project's threads, for a Chat Project's page. */
    readonly projectId?: string;
    readonly limit: number;
  },
): ReadonlyArray<ChatThread> {
  const where: Array<{ readonly sql: string; readonly values: ReadonlyArray<string> }> = [];
  if (options.projectId !== undefined) {
    where.push({ sql: "t.project_id = ?", values: [options.projectId] });
  }
  if (options.excludeToolsOff) {
    where.push({ sql: "json_type(t.thread_json, '$.toolsOff') IS NULL", values: [] });
  }
  if (options.excludeIds !== undefined && options.excludeIds.length > 0) {
    where.push({
      sql: "t.thread_id NOT IN (SELECT value FROM json_each(?))",
      values: [JSON.stringify(options.excludeIds)],
    });
  }
  const archive = archivePageSql(options.before);
  const rows = connection
    .prepare(`
      SELECT t.thread_id, t.aggregate_version, t.schema_version, t.thread_json,
             r.resume_json AS ur_resume_json, r.status AS ur_status, r.detail AS ur_detail
      FROM chat_thread_projection AS t
      LEFT JOIN usage_resume_projection AS r
        ON r.aggregate_type = 'chat-thread' AND r.aggregate_id = t.thread_id
      WHERE t.lifecycle = 'archived'
        ${where.map((condition) => `AND ${condition.sql}`).join("\n        ")}
        ${archive.after}
      ORDER BY ${archive.time} DESC, t.thread_id ASC
      LIMIT ?
    `)
    .all(
      ...where.flatMap((condition) => condition.values),
      ...archive.parameters,
      options.limit,
    ) as ReadonlyArray<ListedChatThreadRow>;
  return rows.map((row) => listedChatThread(connection, row));
}

interface ListedChatThreadRow extends ChatThreadJsonRow {
  readonly ur_resume_json: string | null;
  readonly ur_status: string | null;
  readonly ur_detail: string | null;
}

/** A listed thread with the usage-resume projection's state in place of its embedded copy. */
function listedChatThread(connection: SqliteConnection, row: ListedChatThreadRow): ChatThread {
  const thread = decodeKeptChatThreadRow(connection, row);
  const usageResume = decodeUsageResumeRow({
    resume_json: row.ur_resume_json,
    status: row.ur_status,
    detail: row.ur_detail,
  });
  const { usageResume: _embedded, ...rest } = thread;
  return usageResume === undefined ? rest : { ...rest, usageResume };
}

/**
 * Read active sidebar metadata through each thread's indexed rows. A global
 * activity grouping also scanned archived history on every navigation read,
 * including reads during streamed replies. The
 * thread view intentionally remains the transcript read; using it here would
 * load every turn, attachment, citation, and work item once per row.
 *
 * `executing` mirrors the Chat service's in-flight check: a queued or streaming
 * attempt means a turn is running. Waiting attempts are not executing — they
 * are awaiting input, which the board treats separately.
 *
 * `threadIds` limits the read to those threads' rows, so a caller that needs
 * one row does not compute the subselects of every thread. `limit`, `before`
 * and `excludeIds` cut in SQL for the same reason: rows past the page, and
 * hidden sidecars, are never decoded. `executingOnly` finds the running turns
 * of any age without reading the idle threads' rows.
 */
export function readChatNavigation(
  connection: SqliteConnection,
  options: {
    readonly threadIds?: ReadonlyArray<string>;
    readonly excludeIds?: ReadonlyArray<string>;
    readonly excludeToolsOff?: boolean;
    readonly executingOnly?: boolean;
    /** Only rows older than this one, in the listing's order. */
    readonly before?: ArchivedThreadsPosition;
    readonly limit?: number;
  } = {},
): ReadonlyArray<ChatNavigationThread> {
  const where: Array<{ readonly sql: string; readonly values: ReadonlyArray<string> }> = [];
  if (options.threadIds !== undefined) {
    where.push({
      sql: "thread.thread_id IN (SELECT value FROM json_each(?))",
      values: [JSON.stringify(options.threadIds)],
    });
  }
  if (options.excludeIds !== undefined && options.excludeIds.length > 0) {
    where.push({
      sql: "thread.thread_id NOT IN (SELECT value FROM json_each(?))",
      values: [JSON.stringify(options.excludeIds)],
    });
  }
  if (options.excludeToolsOff) {
    where.push({ sql: "json_type(thread.thread_json, '$.toolsOff') IS NULL", values: [] });
  }
  if (options.executingOnly === true) {
    where.push({
      sql: `EXISTS (
        SELECT 1 FROM chat_attempt_projection
        WHERE thread_id = thread.thread_id
          AND json_extract(attempt_json, '$.outcome') IN ('queued', 'streaming')
      )`,
      values: [],
    });
  }
  if (options.before !== undefined) {
    where.push({
      sql: "(thread.updated_at < ? OR (thread.updated_at = ? AND thread.thread_id > ?))",
      values: [options.before.timestamp, options.before.timestamp, options.before.id],
    });
  }
  const rows = connection
    .prepare(`
      SELECT thread.thread_id, thread.aggregate_version, thread.schema_version, thread.thread_json,
             (SELECT max(last_sequence) FROM (
               SELECT thread.last_sequence AS last_sequence
               UNION ALL SELECT last_sequence FROM chat_turn_projection
                 WHERE thread_id = thread.thread_id
               UNION ALL SELECT last_sequence FROM chat_attempt_projection
                 WHERE thread_id = thread.thread_id
               UNION ALL SELECT last_sequence FROM chat_streamed_response_projection
                 WHERE thread_id = thread.thread_id
               UNION ALL SELECT last_sequence FROM chat_attachment_projection
                 WHERE thread_id = thread.thread_id
               UNION ALL SELECT last_sequence FROM chat_citation_projection
                 WHERE thread_id = thread.thread_id
               UNION ALL SELECT last_sequence FROM thread_work_item_projection
                 WHERE thread_id = thread.thread_id
               UNION ALL SELECT last_sequence FROM thread_follow_up_projection
                 WHERE thread_id = thread.thread_id
               UNION ALL SELECT last_sequence FROM chat_purge_projection
                 WHERE thread_id = thread.thread_id
               UNION ALL SELECT last_sequence FROM chat_turn_route_projection
                 WHERE thread_id = thread.thread_id
             )) AS last_sequence,
             coalesce(follow_up.state = 'open', 0) AS follow_up_open,
             EXISTS (
               SELECT 1 FROM chat_attempt_projection
               WHERE thread_id = thread.thread_id
                 AND json_extract(attempt_json, '$.outcome') IN ('queued', 'streaming')
             ) AS executing,
             EXISTS (
               SELECT 1 FROM chat_attempt_projection AS attempt
               INNER JOIN chat_turn_projection AS stopped
                 ON stopped.turn_id = attempt.turn_id
               WHERE attempt.thread_id = thread.thread_id
                 AND json_extract(attempt.attempt_json, '$.outcome') = 'waiting'
                 AND json_extract(attempt.attempt_json, '$.usageLimit') IS NOT NULL
                 -- No retry has replaced this attempt.
                 AND json_extract(stopped.turn_json, '$.attempts[#-1].id') = attempt.attempt_id
                 -- No later turn has passed it. A rewound edit can leave an
                 -- unrewound turn superseded, so then the turn order decides.
                 AND NOT EXISTS (
                   SELECT 1 FROM chat_turn_projection AS later
                   WHERE later.thread_id = thread.thread_id
                     AND later.sequence > stopped.sequence
                     AND json_type(later.turn_json, '$.rewound') IS NULL
                     AND NOT EXISTS (
                       SELECT 1 FROM chat_turn_projection AS edit
                       WHERE edit.thread_id = thread.thread_id
                         AND edit.sequence > later.sequence
                         AND json_type(edit.turn_json, '$.rewound') IS NOT NULL
                         AND json_type(edit.turn_json, '$.supersedes') IS NOT NULL
                     )
                 )
             ) AS limit_waiting,
             (
               SELECT attempt.attempt_id FROM chat_attempt_projection AS attempt
               INNER JOIN chat_turn_projection AS stopped
                 ON stopped.turn_id = attempt.turn_id
               WHERE attempt.thread_id = thread.thread_id
                 AND json_extract(attempt.attempt_json, '$.outcome') = 'failed'
                 AND json_type(stopped.turn_json, '$.rewound') IS NULL
                 -- A branch's copies of its source's turns failed there, not here.
                 AND stopped.sequence > coalesce(
                   json_extract(thread.thread_json, '$.branchedFrom.carriedTurnCount'), 0
                 )
                 -- An edit that revised this turn replaced it, even when the
                 -- edit was rewound afterwards: the conversation no longer
                 -- holds the failed turn.
                 AND NOT EXISTS (
                   SELECT 1 FROM chat_turn_projection AS edit
                   WHERE edit.thread_id = thread.thread_id
                     AND edit.sequence > stopped.sequence
                     AND json_extract(edit.turn_json, '$.supersedes') = stopped.turn_id
                 )
                 -- The same conditions as limit_waiting: no retry has replaced
                 -- this attempt and no later turn has passed it.
                 AND json_extract(stopped.turn_json, '$.attempts[#-1].id') = attempt.attempt_id
                 AND NOT EXISTS (
                   SELECT 1 FROM chat_turn_projection AS later
                   WHERE later.thread_id = thread.thread_id
                     AND later.sequence > stopped.sequence
                     AND json_type(later.turn_json, '$.rewound') IS NULL
                     AND NOT EXISTS (
                       SELECT 1 FROM chat_turn_projection AS edit
                       WHERE edit.thread_id = thread.thread_id
                         AND edit.sequence > later.sequence
                         AND json_type(edit.turn_json, '$.rewound') IS NOT NULL
                         AND json_type(edit.turn_json, '$.supersedes') IS NOT NULL
                     )
                 )
               -- A rewound edit can leave two failed turns unpassed; the
               -- newest one is the current stop.
               ORDER BY stopped.sequence DESC
               LIMIT 1
             ) AS latest_failed_attempt
      FROM chat_thread_projection AS thread
      LEFT JOIN thread_follow_up_projection AS follow_up
        ON follow_up.thread_id = thread.thread_id
      WHERE thread.lifecycle = 'active'
        ${where.map((condition) => `AND ${condition.sql}`).join("\n        ")}
      ORDER BY thread.updated_at DESC, thread.thread_id ASC
      ${options.limit === undefined ? "" : "LIMIT ?"}
    `)
    .all(
      ...where.flatMap((condition) => condition.values),
      ...(options.limit === undefined ? [] : [options.limit]),
    ) as ReadonlyArray<{
    readonly thread_id: string;
    readonly aggregate_version: number;
    readonly schema_version: number;
    readonly thread_json: string;
    readonly last_sequence: number;
    readonly follow_up_open: number;
    readonly executing: number;
    readonly limit_waiting: number;
    readonly latest_failed_attempt: string | null;
  }>;
  return rows.map((row) => {
    const thread = decodeKeptChatThreadRow(connection, row);
    // Only a thread whose stop may still be current reads its turn order: a
    // retried or passed stop leaves its waiting attempt in history for good.
    const limited = row.limit_waiting === 1 ? readChatLimitedFact(connection, thread) : undefined;
    // Names the stopped attempt, so a client tells a retry that stopped again
    // from the stop it already announced.
    const stoppedAttemptId = limited?.attemptId ?? row.latest_failed_attempt ?? undefined;
    return decodeChatNavigationThread({
      id: thread.id,
      ...(thread.toolsOff === true ? { toolsOff: true } : {}),
      ...(thread.restartContinuationOff === true ? { restartContinuationOff: true } : {}),
      ...(thread.autoSettle === undefined ? {} : { autoSettle: thread.autoSettle }),
      ...(thread.branchedFrom === undefined
        ? {}
        : { branchedFrom: { threadId: thread.branchedFrom.threadId } }),
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      title: thread.title,
      providerInstanceId: thread.providerInstanceId,
      updatedAt: thread.updatedAt,
      lastSequence: row.last_sequence,
      followUpOpen: row.follow_up_open === 1,
      executing: row.executing === 1,
      ...(limited === undefined ? {} : { limited: limited.limited }),
      ...(row.latest_failed_attempt === null ? {} : { latestTurnFailed: true }),
      ...(stoppedAttemptId === undefined ? {} : { stoppedAttemptId }),
      ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
      ...(thread.snooze === undefined ? {} : { snooze: thread.snooze }),
      ...(thread.quietUpdate === undefined ? {} : { quietUpdate: thread.quietUpdate }),
      ...(thread.settledFrom === undefined ? {} : { settledFrom: thread.settledFrom }),
      ...(thread.pinned === true ? { pinned: true } : {}),
    });
  });
}

/** The current usage-limit stop on a thread's latest active turn, if any, and its attempt. */
function readChatLimitedFact(
  connection: SqliteConnection,
  thread: ChatThread,
): { readonly limited: ThreadUsageLimited; readonly attemptId: string } | undefined {
  const turnId = readTurnIds(connection, thread.id).active.at(-1);
  if (turnId === undefined) return undefined;
  const row = connection
    .prepare(`
      SELECT schema_version, turn_json
      FROM chat_turn_projection
      WHERE turn_id = ?
    `)
    .get(turnId) as { readonly schema_version: number; readonly turn_json: string } | undefined;
  if (row === undefined) return undefined;
  assertChatProjectionSchema(row.schema_version);
  const attempt = decodeChatTurn(JSON.parse(row.turn_json)).attempts.at(-1);
  if (attempt === undefined) return undefined;
  const stop = currentUsageLimitStop(hydrateThreadUsageResume(connection, thread), {
    state: attempt.outcome,
    limit: attempt.usageLimit,
    turnId,
    attemptId: String(attempt.id),
  });
  return stop === undefined
    ? undefined
    : { limited: limitedThreadFact(stop.limit), attemptId: String(attempt.id) };
}

function* readStoredChatTurns(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): Iterable<ChatTurn> {
  const turnRows = connection
    .prepare(`
      SELECT schema_version, turn_json
      FROM chat_turn_projection
      WHERE thread_id = ?
      ORDER BY sequence ASC
    `)
    .all(threadId) as ReadonlyArray<{
    readonly schema_version: number;
    readonly turn_json: string;
  }>;
  for (const { schema_version, turn_json } of turnRows) {
    assertChatProjectionSchema(schema_version);
    yield decodeChatTurn(JSON.parse(turn_json));
  }
}

/**
 * Recovery needs every recorded reference, even on an earlier or rewound
 * turn. Keep the same schema checks without loading responses or bodies.
 */
export function readChatTurnAttachmentIds(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ReadonlySet<ChatAttachmentId> {
  const ids = new Set<ChatAttachmentId>();
  for (const turn of readStoredChatTurns(connection, threadId)) {
    for (const id of turn.attachmentIds) ids.add(id);
  }
  return ids;
}

export function readChatThreadView(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ChatThreadView | undefined {
  const thread = readRawThread(connection, threadId);
  if (thread === undefined) return undefined;
  const turns = Array.from(readStoredChatTurns(connection, threadId), (turn) =>
    withStreamedResponses(connection, turn),
  );
  const attachments = readChatAttachments(connection, threadId);
  const citations = readChatCitations(connection, threadId);
  const contents = readChatContentBodies(connection, threadId, turns, citations);
  const routeDecisions = readChatTurnRouteDecisions(connection, threadId);
  return decodeChatThreadView({
    ...readChatThreadViewHead(connection, thread),
    turns,
    contents,
    attachments,
    citations,
    ...(routeDecisions.length === 0 ? {} : { routeDecisions }),
  });
}

/**
 * How many bytes of encoded turns one Chat window may carry before it stops
 * adding turns. A Chat turn carries its message, every attempt's reply and
 * research (each body twice, as text and as parts), its attachments, sources,
 * and route receipt, so a page of the maximum turns could otherwise pass the
 * 8 MiB a paired device's response is cut at and fail to decode there.
 */
export const CHAT_THREAD_WINDOW_BYTES = 2 * 1024 * 1024;

/** Where a window starts reading: the newest turns, or beside one named active turn. */
export type ChatThreadWindowAnchor =
  | { readonly kind: "newest" }
  | { readonly kind: "before"; readonly turnId: ChatTurnId }
  | { readonly kind: "after"; readonly turnId: ChatTurnId }
  | { readonly kind: "through"; readonly turnId: ChatTurnId };

export type ChatThreadWindowRead =
  | { readonly kind: "window"; readonly window: ChatThreadWindow }
  | { readonly kind: "missing" }
  /** The anchor is not an active turn of this thread: unknown, or an edit superseded it. */
  | { readonly kind: "stale" };

/**
 * One contiguous run of the thread's active turns, oldest first, for a client
 * that opens on the newest turns and loads the rest on request. Superseded
 * turns are never paged: the page counts them in `supersededTurnCount`
 * instead, so the revised-message notice stays exact while they are not
 * loaded. Attachments, sources, and route receipts are the page's own; the
 * newest page (`hasLater` false) also carries what belongs to no turn yet, an
 * attachment waiting for the next message and a route receipt whose turn was
 * never accepted, because those sit after the last turn.
 *
 * The run stops at `limit` turns or once its encoded turns would pass
 * `CHAT_THREAD_WINDOW_BYTES`, and always holds at least one turn when the
 * thread has one. `through` is the page that ends with the named turn.
 */
export function readChatThreadWindow(
  connection: SqliteConnection,
  threadId: ChatThreadId,
  request: { readonly limit: number; readonly anchor: ChatThreadWindowAnchor },
): ChatThreadWindowRead {
  const thread = readRawThread(connection, threadId);
  if (thread === undefined) return { kind: "missing" };
  const { journaled, active } = readTurnIds(connection, threadId);
  const anchor = request.anchor;
  let start = active.length;
  let end = active.length;
  let walk: "back" | "forward" = "back";
  if (anchor.kind !== "newest") {
    const at = active.indexOf(String(anchor.turnId));
    if (at === -1) return { kind: "stale" };
    if (anchor.kind === "before") start = end = at;
    else if (anchor.kind === "through") start = end = at + 1;
    else {
      start = end = at + 1;
      walk = "forward";
    }
  }
  const pages: ChatTurnWindowPiece[] = [];
  let bytes = 0;
  while (pages.length < request.limit) {
    const turnId = walk === "back" ? active[start - 1] : active[end];
    if (turnId === undefined) break;
    const piece = readChatTurnWindowPiece(connection, threadId, turnId);
    if (pages.length > 0 && bytes + piece.bytes > CHAT_THREAD_WINDOW_BYTES) break;
    bytes += piece.bytes;
    if (walk === "back") {
      pages.unshift(piece);
      start -= 1;
    } else {
      pages.push(piece);
      end += 1;
    }
  }
  const hasLater = end < active.length;
  const journaledTurnIds = new Set(journaled);
  const pageTurnIds = new Set(pages.map((piece) => String(piece.turn.id)));
  const citations = pages.flatMap((piece) => piece.citations);
  const attachments = [
    ...pages.flatMap((piece) => piece.attachments),
    ...(hasLater ? [] : readChatAttachmentsWithoutTurn(connection, threadId)),
  ].toSorted((left, right) => compareIds(left.id, right.id));
  const routeDecisions = (
    hasLater
      ? pages.flatMap((piece) => (piece.routeDecision === undefined ? [] : [piece.routeDecision]))
      : readChatTurnRouteDecisions(connection, threadId).filter(
          (decision) =>
            pageTurnIds.has(String(decision.turnId)) ||
            !journaledTurnIds.has(String(decision.turnId)),
        )
  ).toSorted(
    (left, right) =>
      compareIds(left.decidedAt, right.decidedAt) || compareIds(left.turnId, right.turnId),
  );
  const contentById = new Map(
    pages.flatMap((piece) => piece.contents).map((content) => [String(content.contentId), content]),
  );
  return {
    kind: "window",
    window: decodeChatThreadWindow({
      version: 1,
      view: {
        ...readChatThreadViewHead(connection, thread),
        turns: pages.map((piece) => piece.turn),
        contents: [...contentById.keys()].sort().flatMap((id) => {
          const content = contentById.get(id);
          return content === undefined ? [] : [content];
        }),
        attachments,
        citations: citations.toSorted((left, right) =>
          compareIds(left.citationId, right.citationId),
        ),
        ...(routeDecisions.length === 0 ? {} : { routeDecisions }),
      },
      hasEarlier: start > 0,
      hasLater,
      supersededTurnCount: journaled.length - active.length,
    }),
  };
}

/** One turn with everything the window carries for it, and its encoded size. */
interface ChatTurnWindowPiece {
  readonly turn: ChatTurn;
  readonly contents: ReadonlyArray<ReturnType<typeof decodeChatContentBody>>;
  readonly attachments: ReadonlyArray<ReturnType<typeof decodeChatAttachment>>;
  readonly citations: ReadonlyArray<ReturnType<typeof decodeChatCitation>>;
  readonly routeDecision: ChatTurnRouteDecision | undefined;
  readonly bytes: number;
}

function readChatTurnWindowPiece(
  connection: SqliteConnection,
  threadId: ChatThreadId,
  turnId: string,
): ChatTurnWindowPiece {
  const row = connection
    .prepare(`
      SELECT schema_version, turn_json
      FROM chat_turn_projection
      WHERE thread_id = ? AND turn_id = ?
    `)
    .get(threadId, turnId) as
    | { readonly schema_version: number; readonly turn_json: string }
    | undefined;
  if (row === undefined) throw new Error("Chat projection turn order is inconsistent");
  assertChatProjectionSchema(row.schema_version);
  const turn = withStreamedResponses(connection, decodeChatTurn(JSON.parse(row.turn_json)));
  const attachments = readChatProjectionRows(
    connection,
    `SELECT schema_version, attachment_json AS json
     FROM chat_attachment_projection
     WHERE thread_id = ? AND turn_id = ?`,
    [threadId, turnId],
    decodeChatAttachment,
  );
  const citations = readChatProjectionRows(
    connection,
    `SELECT schema_version, citation_json AS json
     FROM chat_citation_projection
     WHERE thread_id = ? AND turn_id = ?`,
    [threadId, turnId],
    decodeChatCitation,
  );
  const decision = readChatTurnRouteDecision(connection, turnId);
  const routeDecision =
    decision !== undefined && String(decision.threadId) === String(threadId) ? decision : undefined;
  const contents = readChatContentBodies(connection, threadId, [turn], citations);
  const bytes = Buffer.byteLength(
    JSON.stringify({ turn, contents, attachments, citations, routeDecision }),
    "utf8",
  );
  return { turn, contents, attachments, citations, routeDecision, bytes };
}

function readChatAttachmentsWithoutTurn(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ReadonlyArray<ReturnType<typeof decodeChatAttachment>> {
  return readChatProjectionRows(
    connection,
    `SELECT schema_version, attachment_json AS json
     FROM chat_attachment_projection
     WHERE thread_id = ? AND turn_id IS NULL`,
    [threadId],
    decodeChatAttachment,
  );
}

function readChatProjectionRows<T>(
  connection: SqliteConnection,
  sql: string,
  parameters: ReadonlyArray<string>,
  decode: (value: unknown) => T,
): ReadonlyArray<T> {
  const rows = connection.prepare(sql).all(...parameters) as ReadonlyArray<{
    readonly schema_version: number;
    readonly json: string;
  }>;
  return rows.map(({ schema_version, json }) => {
    assertChatProjectionSchema(schema_version);
    return decode(JSON.parse(json));
  });
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * The thread-wide part of a view that every read carries whole: the thread,
 * its task list and follow-up, and the newest sequence any of its projections
 * reached, which is where a client's event stream continues from.
 */
function readChatThreadViewHead(connection: SqliteConnection, thread: ChatThread) {
  const threadId = thread.id;
  const workState = readThreadWorkState(connection, threadId);
  const lastSequenceRow = connection
    .prepare(`
      SELECT coalesce(max(last_sequence), 0) AS last_sequence
      FROM (
        SELECT last_sequence FROM chat_thread_projection WHERE thread_id = ?
        UNION ALL
        SELECT last_sequence FROM chat_turn_projection WHERE thread_id = ?
        UNION ALL
        SELECT last_sequence FROM chat_attempt_projection WHERE thread_id = ?
        UNION ALL
        SELECT last_sequence FROM chat_streamed_response_projection WHERE thread_id = ?
        UNION ALL
        SELECT last_sequence FROM chat_turn_route_projection WHERE thread_id = ?
        UNION ALL
        SELECT last_sequence FROM chat_attachment_projection WHERE thread_id = ?
        UNION ALL
        SELECT last_sequence FROM chat_citation_projection WHERE thread_id = ?
        UNION ALL
        SELECT last_sequence FROM thread_work_item_projection WHERE thread_id = ?
        UNION ALL
        SELECT last_sequence FROM thread_follow_up_projection WHERE thread_id = ?
        UNION ALL
        SELECT last_sequence FROM chat_purge_projection WHERE thread_id = ?
      )
    `)
    .get(
      threadId,
      threadId,
      threadId,
      threadId,
      threadId,
      threadId,
      threadId,
      threadId,
      threadId,
      threadId,
    ) as {
    readonly last_sequence: number;
  };
  return {
    thread,
    lastSequence: lastSequenceRow.last_sequence,
    workItems: workState.workList.items,
    workListVersion: workState.workList.version,
    followUpVersion: workState.followUpVersion,
    ...(workState.followUp === undefined ? {} : { followUp: workState.followUp }),
  };
}

function readChatAttachments(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ReadonlyArray<ReturnType<typeof decodeChatAttachment>> {
  const rows = connection
    .prepare(`
      SELECT schema_version, attachment_json
      FROM chat_attachment_projection
      WHERE thread_id = ?
      ORDER BY attachment_id ASC
    `)
    .all(threadId) as ReadonlyArray<{
    readonly schema_version: number;
    readonly attachment_json: string;
  }>;
  return rows.map(({ schema_version, attachment_json }) => {
    assertChatProjectionSchema(schema_version);
    return decodeChatAttachment(JSON.parse(attachment_json));
  });
}

function readChatCitations(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ReadonlyArray<ReturnType<typeof decodeChatCitation>> {
  const rows = connection
    .prepare(`
      SELECT schema_version, citation_json
      FROM chat_citation_projection
      WHERE thread_id = ?
      ORDER BY citation_id ASC
    `)
    .all(threadId) as ReadonlyArray<{
    readonly schema_version: number;
    readonly citation_json: string;
  }>;
  return rows.map(({ schema_version, citation_json }) => {
    assertChatProjectionSchema(schema_version);
    return decodeChatCitation(JSON.parse(citation_json));
  });
}

function readChatContentBodies(
  connection: SqliteConnection,
  threadId: ChatThreadId,
  turns: ReadonlyArray<ReturnType<typeof decodeChatTurn>>,
  citations: ReadonlyArray<ReturnType<typeof decodeChatCitation>>,
): ReadonlyArray<ReturnType<typeof decodeChatContentBody>> {
  const contentIds = new Set<string>();
  for (const turn of turns) {
    contentIds.add(String(turn.userMessageRef.contentId));
    for (const attempt of turn.attempts) {
      for (const responseRef of attempt.responseRefs) {
        contentIds.add(String(responseRef.contentId));
      }
      if (attempt.researchRef !== undefined) {
        contentIds.add(String(attempt.researchRef.contentId));
      }
      // The words Sees images wrote for the turn's images, read back into
      // a later turn's history.
      for (const image of attempt.describedImages ?? []) {
        contentIds.add(String(image.description.contentId));
      }
    }
  }
  for (const citation of citations) {
    if (citation.snippetRef !== undefined) {
      contentIds.add(String(citation.snippetRef.contentId));
    }
  }
  const contents: Array<ReturnType<typeof decodeChatContentBody>> = [];
  for (const contentId of [...contentIds].sort()) {
    const projected = readChatContent(connection, contentId);
    if (projected === undefined || String(projected.threadId) !== String(threadId)) {
      throw new Error("Chat projection content is inconsistent");
    }
    contents.push(
      decodeChatContentBody({
        contentId: projected.contentId,
        role: projected.role,
        body: projected.body,
        digest: projected.digest,
        byteLength: projected.byteLength,
        parts: [...resolveChatMessageParts({ role: projected.role, body: projected.body })],
      }),
    );
  }
  return contents;
}

export function readChatContent(
  connection: SqliteConnection,
  contentId: string,
): ProjectedChatContent | undefined {
  const row = connection
    .prepare(`
      SELECT content_id, thread_id, content_role, body_text, digest, byte_length
      FROM chat_content_store
      WHERE content_id = ?
    `)
    .get(contentId) as
    | {
        readonly content_id: string;
        readonly thread_id: string;
        readonly content_role: ChatContentRole;
        readonly body_text: string;
        readonly digest: string;
        readonly byte_length: number;
      }
    | undefined;
  if (row === undefined) return undefined;
  return {
    contentId: row.content_id,
    threadId: decodeChatThreadId(row.thread_id),
    role: row.content_role,
    body: row.body_text,
    digest: row.digest,
    byteLength: row.byte_length,
  };
}

/** The attempt as the projection holds it, with every reference streamed so far. */
export function readChatAttempt(
  connection: SqliteConnection,
  attemptId: string,
): ChatAttempt | undefined {
  const row = connection
    .prepare("SELECT attempt_json FROM chat_attempt_projection WHERE attempt_id = ?")
    .get(attemptId) as { readonly attempt_json: string } | undefined;
  if (row === undefined) return undefined;
  const attempt = decodeProjection(() => decodeChatAttempt(JSON.parse(row.attempt_json)));
  return attemptWithStreamedResponses(connection, attempt);
}

/**
 * The attempt with the references streamed since its last whole event, in
 * the order they were journaled, and the time the latest one was streamed.
 */
function attemptWithStreamedResponses(
  connection: SqliteConnection,
  attempt: ChatAttempt,
): ChatAttempt {
  const rows = connection
    .prepare(`
      SELECT response_ref_json, updated_at
      FROM chat_streamed_response_projection
      WHERE attempt_id = ?
      ORDER BY last_sequence ASC
    `)
    .all(String(attempt.id)) as ReadonlyArray<{
    readonly response_ref_json: string;
    readonly updated_at: string;
  }>;
  const last = rows.at(-1);
  if (last === undefined) return attempt;
  const held = new Set(attempt.responseRefs.map((reference) => String(reference.contentId)));
  const streamed = rows
    .map((row) => JSON.parse(row.response_ref_json) as { readonly contentId: string })
    .filter((reference) => !held.has(reference.contentId));
  return decodeProjection(() =>
    decodeChatAttempt({
      ...attempt,
      responseRefs: [...attempt.responseRefs, ...streamed],
      // A tool step journaled after the last streamed delta is the later change.
      updatedAt: last.updated_at > attempt.updatedAt ? last.updated_at : attempt.updatedAt,
    }),
  );
}

function withStreamedResponses(connection: SqliteConnection, turn: ChatTurn): ChatTurn {
  return {
    ...turn,
    attempts: turn.attempts.map((attempt) => attemptWithStreamedResponses(connection, attempt)),
  };
}

export function searchChatThreads(
  connection: SqliteConnection,
  query: string,
): ReadonlyArray<ChatThread> {
  const normalized = normalizeSearchText(query);
  if (normalized.length === 0) return [];
  const rows = connection
    .prepare(`
      SELECT thread.schema_version, thread.thread_json
      FROM chat_search_projection AS search
      INNER JOIN chat_thread_projection AS thread
        ON thread.thread_id = search.thread_id
      WHERE search.search_text LIKE '%' || ? || '%'
        AND thread.lifecycle != 'deleted'
      ORDER BY thread.updated_at DESC, thread.thread_id ASC
    `)
    .all(normalized) as ReadonlyArray<{
    readonly schema_version: number;
    readonly thread_json: string;
  }>;
  return rows.map(({ schema_version, thread_json }) => {
    assertChatProjectionSchema(schema_version);
    return decodeChatThread(JSON.parse(thread_json));
  });
}

export interface ChatTranscriptSearchRows {
  readonly hits: ReadonlyArray<ChatTranscriptSearchHit>;
  readonly truncated: boolean;
}

/**
 * Message-body search over per-content projection rows. Returns active and
 * archived threads only. Hidden sidecar thread ids are excluded before the
 * result cap so truncation reflects visible matches only. Snippets are clipped
 * around the first hit in the stored body text.
 */
export function searchChatTranscript(
  connection: SqliteConnection,
  query: string,
  excludeThreadIds: ReadonlySet<string> = new Set<string>(),
  limit: number = MAX_CHAT_TRANSCRIPT_SEARCH_HITS,
): ChatTranscriptSearchRows {
  const normalized = normalizeSearchText(query);
  if (normalized.length === 0 || limit <= 0) {
    return { hits: [], truncated: false };
  }
  const excluded = [...excludeThreadIds];
  const excludeClause =
    excluded.length === 0
      ? ""
      : `AND thread.thread_id NOT IN (${excluded.map(() => "?").join(", ")})`;
  const fetchLimit = limit + 1;
  const rows = connection
    .prepare(`
      SELECT
        search.schema_version AS search_schema_version,
        search.content_id AS content_id,
        search.turn_id AS turn_id,
        search.search_text AS search_text,
        thread.schema_version AS thread_schema_version,
        thread.thread_json AS thread_json,
        content.body_text AS body_text
      FROM chat_transcript_search_projection AS search
      INNER JOIN chat_thread_projection AS thread
        ON thread.thread_id = search.thread_id
      INNER JOIN chat_content_store AS content
        ON content.content_id = search.content_id
      WHERE search.search_text LIKE '%' || ? || '%' ESCAPE '\\'
        AND thread.lifecycle IN ('active', 'archived')
        ${excludeClause}
      ORDER BY thread.updated_at DESC, search.turn_id ASC, search.content_id ASC
      LIMIT ?
    `)
    .all(escapeLikePattern(normalized), ...excluded, fetchLimit) as ReadonlyArray<{
    readonly search_schema_version: number;
    readonly content_id: string;
    readonly turn_id: string;
    readonly search_text: string;
    readonly thread_schema_version: number;
    readonly thread_json: string;
    readonly body_text: string;
  }>;

  const truncated = rows.length > limit;
  const hits: ChatTranscriptSearchHit[] = [];
  for (const row of rows.slice(0, limit)) {
    assertChatProjectionSchema(row.search_schema_version);
    assertChatProjectionSchema(row.thread_schema_version);
    const thread = decodeChatThread(JSON.parse(row.thread_json));
    if (thread.lifecycle !== "active" && thread.lifecycle !== "archived") continue;
    const clipped = clipTranscriptSearchSnippet(row.body_text, normalized);
    hits.push({
      threadId: thread.id,
      title: thread.title,
      lifecycle: thread.lifecycle,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      turnId: decodeChatTurnId(row.turn_id),
      snippet: clipped.snippet,
      ...(clipped.matchRanges.length === 0 ? {} : { matchRanges: clipped.matchRanges }),
    });
  }
  return { hits, truncated };
}

export interface ProjectedThreadWorkState {
  readonly workList: ThreadWorkList;
  readonly followUpVersion: AggregateVersion;
  readonly followUp: ThreadFollowUp | undefined;
}

export function readThreadWorkList(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ThreadWorkList {
  const rows = connection
    .prepare(`
      SELECT schema_version, work_item_json
      FROM thread_work_item_projection
      WHERE thread_id = ?
      ORDER BY json_extract(work_item_json, '$.position') ASC,
               json_extract(work_item_json, '$.id') ASC
    `)
    .all(threadId) as ReadonlyArray<{
    readonly schema_version: number;
    readonly work_item_json: string;
  }>;
  const items = rows.map(({ schema_version, work_item_json }) => {
    assertChatProjectionSchema(schema_version);
    return decodeThreadWorkItem(JSON.parse(work_item_json));
  });
  return {
    threadId,
    version: readAggregateVersion(connection, "thread-work-list", threadId),
    items,
  };
}

export function readThreadFollowUp(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ThreadFollowUp | undefined {
  const row = connection
    .prepare(`
      SELECT schema_version, follow_up_json
      FROM thread_follow_up_projection
      WHERE thread_id = ?
    `)
    .get(threadId) as
    | { readonly schema_version: number; readonly follow_up_json: string }
    | undefined;
  if (row === undefined) return undefined;
  assertChatProjectionSchema(row.schema_version);
  return decodeThreadFollowUp(JSON.parse(row.follow_up_json));
}

export function readThreadWorkState(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ProjectedThreadWorkState {
  return {
    workList: readThreadWorkList(connection, threadId),
    followUpVersion: readAggregateVersion(connection, "thread-follow-up", threadId),
    followUp: readThreadFollowUp(connection, threadId),
  };
}

export function hasProcessedFollowUpTrigger(
  connection: SqliteConnection,
  threadId: ChatThreadId,
  sourceEventId: string,
): boolean {
  const row = connection
    .prepare(`
      SELECT 1 AS found
      FROM event_journal
      WHERE aggregate_type = 'thread-follow-up'
        AND aggregate_id = ?
        AND causation_id = ?
      LIMIT 1
    `)
    .get(threadId, sourceEventId) as { readonly found: 1 } | undefined;
  return row !== undefined;
}

export function readChatTurnRouteDecision(
  connection: SqliteConnection,
  turnId: string,
): ChatTurnRouteDecision | undefined {
  const row = connection
    .prepare(`
      SELECT schema_version, decision_json
      FROM chat_turn_route_projection
      WHERE turn_id = ?
    `)
    .get(turnId) as { readonly schema_version: number; readonly decision_json: string } | undefined;
  if (row === undefined) return undefined;
  assertChatProjectionSchema(row.schema_version);
  return decodeChatTurnRouteDecision(JSON.parse(row.decision_json));
}

export function readChatTurnRouteDecisions(
  connection: SqliteConnection,
  threadId: ChatThreadId,
): ReadonlyArray<ChatTurnRouteDecision> {
  const rows = connection
    .prepare(`
      SELECT schema_version, decision_json
      FROM chat_turn_route_projection
      WHERE thread_id = ?
      ORDER BY decided_at ASC, turn_id ASC
    `)
    .all(threadId) as ReadonlyArray<{
    readonly schema_version: number;
    readonly decision_json: string;
  }>;
  return rows.map(({ schema_version, decision_json }) => {
    assertChatProjectionSchema(schema_version);
    return decodeChatTurnRouteDecision(JSON.parse(decision_json));
  });
}

export function readAggregateVersion(
  connection: SqliteConnection,
  aggregateType: string,
  aggregateId: string,
): AggregateVersion {
  const row = connection
    .prepare(`
      SELECT aggregate_version
      FROM aggregate_heads
      WHERE aggregate_type = ? AND aggregate_id = ?
    `)
    .get(aggregateType, aggregateId) as { readonly aggregate_version: number } | undefined;
  return (row?.aggregate_version ?? 0) as AggregateVersion;
}

export function readPendingChatPurges(
  connection: SqliteConnection,
): ReadonlyArray<PendingChatPurge> {
  const rows = connection
    .prepare(`
      SELECT thread_id, requested_at, last_sequence
      FROM chat_purge_projection
      WHERE state = 'pending'
      ORDER BY requested_at ASC, thread_id ASC
    `)
    .all() as ReadonlyArray<{
    readonly thread_id: string;
    readonly requested_at: string;
    readonly last_sequence: number;
  }>;
  return rows.map((row) => ({
    threadId: decodeChatThreadId(row.thread_id),
    requestedAt: row.requested_at,
    lastSequence: row.last_sequence,
  }));
}

function readRawThread(connection: SqliteConnection, threadId: string): ChatThread | undefined {
  const thread = readStoredThread(connection, threadId);
  return thread === undefined ? undefined : hydrateThreadUsageResume(connection, thread);
}

function readStoredThread(connection: SqliteConnection, threadId: string): ChatThread | undefined {
  const row = connection
    .prepare(`
      SELECT thread_id, aggregate_version, schema_version, thread_json
      FROM chat_thread_projection
      WHERE thread_id = ?
    `)
    .get(threadId) as ChatThreadJsonRow | undefined;
  if (row === undefined) return undefined;
  return decodeKeptChatThreadRow(connection, row);
}

interface ChatThreadJsonRow {
  readonly thread_id: string;
  readonly aggregate_version: number;
  readonly schema_version: number;
  readonly thread_json: string;
}

/** A Chat thread row decoded, or answered from the store's kept rows while it is unchanged. */
function decodeKeptChatThreadRow(connection: SqliteConnection, row: ChatThreadJsonRow): ChatThread {
  return keptRowsOf(connection).chatThreads.decode(
    row.thread_id,
    {
      schemaVersion: row.schema_version,
      aggregateVersion: row.aggregate_version,
      columns: [],
      text: row.thread_json,
    },
    () => {
      assertChatProjectionSchema(row.schema_version);
      return decodeChatThread(JSON.parse(row.thread_json));
    },
  );
}

/**
 * The journaled thread copy can embed a resume state that later events moved
 * past; the usage-resume projection is the authoritative read, so every read
 * overrides the embedded copy with it (including clearing it).
 */
function hydrateThreadUsageResume(connection: SqliteConnection, thread: ChatThread): ChatThread {
  const usageResume = readUsageResumeState(connection, "chat-thread", String(thread.id));
  const { usageResume: _embedded, ...rest } = thread;
  return usageResume === undefined ? rest : { ...rest, usageResume };
}

/**
 * The thread's active turn ids, oldest first: what a reader of the thread sees.
 * An edit supersedes the revised turn and every turn after it, so a turn's
 * activity cannot be read from its own row; it takes the fold over the thread.
 * A rewound turn is marked on its own row but takes part in the same fold.
 */
/** The turns a Chat thread shows: not superseded by an edit, not rewound. */
export function readActiveChatTurnIds(
  connection: SqliteConnection,
  threadId: string,
): ReadonlyArray<string> {
  return readTurnIds(connection, threadId).active;
}

/**
 * The fold over a thread's whole turn history. It is named so a reader that
 * must not pay for it (the navigation's limit read) can be held to that by
 * identity, not by how the SQL happens to be spelled.
 */
export const CHAT_TURN_ORDER_SQL = `
      SELECT turn_id, json_extract(turn_json, '$.supersedes') AS supersedes,
        json_type(turn_json, '$.rewound') IS NOT NULL AS rewound
      FROM chat_turn_projection
      WHERE thread_id = ?
      ORDER BY sequence ASC
    `;

function readTurnIds(
  connection: SqliteConnection,
  threadId: string,
): { readonly journaled: ReadonlyArray<string>; readonly active: ReadonlyArray<string> } {
  const order = connection.prepare(CHAT_TURN_ORDER_SQL).all(threadId) as ReadonlyArray<{
    readonly turn_id: string;
    readonly supersedes: string | null;
    readonly rewound: number;
  }>;
  const active = activeChatTurns(
    order.map((row) => ({
      id: row.turn_id,
      ...(row.supersedes === null ? {} : { supersedes: row.supersedes }),
      ...(row.rewound === 0 ? {} : { rewound: true }),
    })),
  ).map((turn) => turn.id);
  return { journaled: order.map((row) => row.turn_id), active };
}

/**
 * Whether a later edit replaced this turn: it names a turn at or before this
 * one. Streaming indexes each delta, so this reads only the turns after this
 * one (none, for the turn being streamed) rather than folding the whole thread.
 */
function isTurnReplacedByEdit(
  connection: SqliteConnection,
  turn: Pick<ChatTurn, "threadId" | "sequence">,
): boolean {
  return (
    connection
      .prepare(`
        SELECT 1
        FROM chat_turn_projection AS edit
        INNER JOIN chat_turn_projection AS revised
          ON revised.thread_id = edit.thread_id
          AND revised.turn_id = json_extract(edit.turn_json, '$.supersedes')
        WHERE edit.thread_id = ?
          AND edit.sequence > ?
          AND revised.sequence <= ?
        LIMIT 1
      `)
      .get(String(turn.threadId), turn.sequence, turn.sequence) !== undefined
  );
}

/**
 * Transcript search finds what the thread shows, so a superseded turn leaves
 * the index the moment an edit replaces it; a hit on one could never be
 * revealed, because the thread window answers stale for a turn it does not show.
 */
function dropInactiveTranscriptSearch(connection: SqliteConnection, threadId: string): void {
  const active = new Set(readTurnIds(connection, threadId).active);
  const indexed = connection
    .prepare("SELECT DISTINCT turn_id FROM chat_transcript_search_projection WHERE thread_id = ?")
    .all(threadId) as ReadonlyArray<{ readonly turn_id: string }>;
  const remove = connection.prepare(
    "DELETE FROM chat_transcript_search_projection WHERE thread_id = ? AND turn_id = ?",
  );
  for (const row of indexed) {
    if (!active.has(row.turn_id)) remove.run(threadId, row.turn_id);
  }
}

function indexTranscriptSearchForTurn(
  connection: SqliteConnection,
  turn: ChatTurn,
  lastSequence: number,
  updatedAt: string,
): void {
  const refs: Array<{ contentId: string }> = [{ contentId: String(turn.userMessageRef.contentId) }];
  for (const attempt of turn.attempts) {
    for (const responseRef of attempt.responseRefs) {
      refs.push({ contentId: String(responseRef.contentId) });
    }
    if (attempt.researchRef !== undefined) {
      refs.push({ contentId: String(attempt.researchRef.contentId) });
    }
  }
  const seen = new Set<string>();
  for (const ref of refs) {
    if (seen.has(ref.contentId)) continue;
    seen.add(ref.contentId);
    upsertTranscriptSearchContent(connection, {
      contentId: ref.contentId,
      turnId: String(turn.id),
      threadId: String(turn.threadId),
      lastSequence,
      updatedAt,
    });
  }
}

/**
 * The content the attempt's last projected state already put through the
 * index. Streaming indexes only what a delta added, so re-indexing an
 * attempt's whole turn read and rewrote every earlier delta's body: a
 * 775-delta reply cost some 300,000 content reads and index writes on the
 * host's one thread. Only what the delta added is new to the index; the user
 * message and earlier attempts were indexed when their own events applied.
 */
function readIndexedAttemptContentIds(
  connection: SqliteConnection,
  attemptId: string,
): ReadonlySet<string> {
  const row = connection
    .prepare("SELECT attempt_json FROM chat_attempt_projection WHERE attempt_id = ?")
    .get(attemptId) as { readonly attempt_json: string } | undefined;
  if (row === undefined) return new Set();
  const previous = JSON.parse(row.attempt_json) as {
    readonly responseRefs?: ReadonlyArray<{ readonly contentId: string }>;
    readonly researchRef?: { readonly contentId: string };
  };
  const ids = new Set((previous.responseRefs ?? []).map((reference) => reference.contentId));
  if (previous.researchRef !== undefined) ids.add(previous.researchRef.contentId);
  // Each streamed delta indexed its own body when it applied.
  const streamed = connection
    .prepare("SELECT content_id FROM chat_streamed_response_projection WHERE attempt_id = ?")
    .all(attemptId) as ReadonlyArray<{ readonly content_id: string }>;
  for (const row of streamed) ids.add(row.content_id);
  return ids;
}

function indexTranscriptSearchForAttempt(
  connection: SqliteConnection,
  turn: ChatTurn,
  attempt: ChatAttempt,
  indexedContentIds: ReadonlySet<string>,
  input: { readonly lastSequence: number; readonly updatedAt: string },
): void {
  const refs =
    attempt.researchRef === undefined
      ? attempt.responseRefs
      : [...attempt.responseRefs, attempt.researchRef];
  for (const ref of refs) {
    const contentId = String(ref.contentId);
    if (indexedContentIds.has(contentId)) continue;
    upsertTranscriptSearchContent(connection, {
      contentId,
      turnId: String(turn.id),
      threadId: String(turn.threadId),
      lastSequence: input.lastSequence,
      updatedAt: input.updatedAt,
    });
  }
}

function upsertTranscriptSearchContent(
  connection: SqliteConnection,
  input: {
    readonly contentId: string;
    readonly turnId: string;
    readonly threadId: string;
    readonly lastSequence: number;
    readonly updatedAt: string;
  },
): void {
  const content = readChatContent(connection, input.contentId);
  if (content === undefined) return;
  const searchText = normalizeSearchText(content.body);
  if (searchText.length === 0) return;
  upsertTranscriptSearch(connection).run(
    input.contentId,
    input.turnId,
    input.threadId,
    content.role,
    CHAT_PROJECTION_SCHEMA_VERSION,
    searchText,
    input.updatedAt,
    input.lastSequence,
  );
}

function decodeProjection<T>(decode: () => T): T {
  try {
    return decode();
  } catch {
    throw new Error("Chat projection event payload is inconsistent");
  }
}

function assertEnvelope(condition: boolean): asserts condition {
  if (!condition) throw new Error("Chat projection event envelope is inconsistent");
}

function upsertSettings(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_settings_projection (
      projection_key, schema_version, settings_json, aggregate_version
    ) VALUES (?, ?, ?, ?)
    ON CONFLICT (projection_key) DO UPDATE SET
      schema_version = excluded.schema_version,
      settings_json = excluded.settings_json,
      aggregate_version = excluded.aggregate_version
    WHERE excluded.aggregate_version >= chat_settings_projection.aggregate_version
  `);
}

function upsertThread(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_thread_projection (
      thread_id, project_id, lifecycle, schema_version, thread_json,
      aggregate_version, updated_at, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (thread_id) DO UPDATE SET
      project_id = excluded.project_id,
      lifecycle = excluded.lifecycle,
      schema_version = excluded.schema_version,
      thread_json = excluded.thread_json,
      aggregate_version = excluded.aggregate_version,
      updated_at = excluded.updated_at,
      last_sequence = excluded.last_sequence
    WHERE excluded.aggregate_version >= chat_thread_projection.aggregate_version
  `);
}

function upsertTurn(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_turn_projection (
      turn_id, thread_id, sequence, schema_version, turn_json,
      aggregate_version, created_at, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (turn_id) DO UPDATE SET
      thread_id = excluded.thread_id,
      sequence = excluded.sequence,
      schema_version = excluded.schema_version,
      turn_json = excluded.turn_json,
      aggregate_version = excluded.aggregate_version,
      created_at = excluded.created_at,
      last_sequence = excluded.last_sequence
    WHERE excluded.aggregate_version >= chat_turn_projection.aggregate_version
  `);
}

function upsertAttempt(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_attempt_projection (
      attempt_id, turn_id, thread_id, schema_version, attempt_json,
      aggregate_version, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (attempt_id) DO UPDATE SET
      turn_id = excluded.turn_id,
      thread_id = excluded.thread_id,
      schema_version = excluded.schema_version,
      attempt_json = excluded.attempt_json,
      aggregate_version = excluded.aggregate_version,
      last_sequence = excluded.last_sequence
    WHERE excluded.aggregate_version >= chat_attempt_projection.aggregate_version
  `);
}

function upsertAttachment(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_attachment_projection (
      attachment_id, thread_id, turn_id, schema_version, attachment_json,
      aggregate_version, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (attachment_id) DO UPDATE SET
      thread_id = excluded.thread_id,
      turn_id = excluded.turn_id,
      schema_version = excluded.schema_version,
      attachment_json = excluded.attachment_json,
      aggregate_version = excluded.aggregate_version,
      last_sequence = excluded.last_sequence
    WHERE excluded.aggregate_version >= chat_attachment_projection.aggregate_version
  `);
}

function upsertCitation(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_citation_projection (
      citation_id, thread_id, turn_id, attempt_id, schema_version, citation_json,
      aggregate_version, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (citation_id) DO UPDATE SET
      thread_id = excluded.thread_id,
      turn_id = excluded.turn_id,
      attempt_id = excluded.attempt_id,
      schema_version = excluded.schema_version,
      citation_json = excluded.citation_json,
      aggregate_version = excluded.aggregate_version,
      last_sequence = excluded.last_sequence
    WHERE excluded.aggregate_version >= chat_citation_projection.aggregate_version
  `);
}

function upsertSearch(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_search_projection (
      thread_id, schema_version, search_text, updated_at, last_sequence
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (thread_id) DO UPDATE SET
      schema_version = excluded.schema_version,
      search_text = excluded.search_text,
      updated_at = excluded.updated_at,
      last_sequence = excluded.last_sequence
    WHERE excluded.last_sequence >= chat_search_projection.last_sequence
  `);
}

function upsertTranscriptSearch(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_transcript_search_projection (
      content_id, turn_id, thread_id, content_role, schema_version,
      search_text, updated_at, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (content_id) DO UPDATE SET
      turn_id = excluded.turn_id,
      thread_id = excluded.thread_id,
      content_role = excluded.content_role,
      schema_version = excluded.schema_version,
      search_text = excluded.search_text,
      updated_at = excluded.updated_at,
      last_sequence = excluded.last_sequence
    WHERE excluded.last_sequence >= chat_transcript_search_projection.last_sequence
  `);
}

function upsertWorkItem(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO thread_work_item_projection (
      thread_id, item_id, schema_version, work_item_json,
      aggregate_version, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (thread_id, item_id) DO UPDATE SET
      schema_version = excluded.schema_version,
      work_item_json = excluded.work_item_json,
      aggregate_version = excluded.aggregate_version,
      last_sequence = excluded.last_sequence
    WHERE excluded.aggregate_version >= thread_work_item_projection.aggregate_version
  `);
}

function upsertFollowUp(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO thread_follow_up_projection (
      thread_id, schema_version, follow_up_json, state,
      aggregate_version, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (thread_id) DO UPDATE SET
      schema_version = excluded.schema_version,
      follow_up_json = excluded.follow_up_json,
      state = excluded.state,
      aggregate_version = excluded.aggregate_version,
      last_sequence = excluded.last_sequence
    WHERE excluded.aggregate_version >= thread_follow_up_projection.aggregate_version
  `);
}

function upsertTurnRouteDecision(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_turn_route_projection (
      turn_id, thread_id, schema_version, decision_json,
      aggregate_version, decided_at, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (turn_id) DO UPDATE SET
      schema_version = excluded.schema_version,
      decision_json = excluded.decision_json,
      aggregate_version = excluded.aggregate_version,
      decided_at = excluded.decided_at,
      last_sequence = excluded.last_sequence
    WHERE excluded.aggregate_version >= chat_turn_route_projection.aggregate_version
  `);
}

function upsertPurge(connection: SqliteConnection): SqliteStatement {
  return connection.prepare(`
    INSERT INTO chat_purge_projection (
      thread_id, state, requested_at, completed_at, last_sequence
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (thread_id) DO UPDATE SET
      state = excluded.state,
      requested_at = chat_purge_projection.requested_at,
      completed_at = excluded.completed_at,
      last_sequence = excluded.last_sequence
    WHERE excluded.last_sequence >= chat_purge_projection.last_sequence
  `);
}
