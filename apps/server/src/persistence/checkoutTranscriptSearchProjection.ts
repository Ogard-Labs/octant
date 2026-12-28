import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeCodeOperationId,
  decodeThreadId,
  type ThreadId,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS,
  MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS,
  type CodeEvidenceReference,
  type CodeOperationId,
  type EventEnvelope,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import {
  THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
  threadMessageSteeredFrom,
} from "../messageQueue/threadMessageSteeredRecord";
import {
  applyInBurstRuns,
  type CodeReplyBurst,
  insertRowsInOrder,
  readBurstTexts,
} from "./batchedReplyBursts";
import { flushDerivedViews } from "./journal";
import type { Projection } from "./projection";
import type { SqliteConnection, SqliteStatement } from "./sqlitePort";
import {
  clipTranscriptSearchSnippet,
  escapeLikePattern,
  normalizeSearchText,
} from "./transcriptSearchText";

const CODE_OPERATION_EVENT_RECORDED = "thread.checkout.operation-event-recorded@1";
/** Frames this view writes rows for besides reply bursts. */
const WRITES_FOR: ReadonlySet<string> = new Set(["conversation-turn-started", "operation-result"]);

interface Statements {
  readonly evidence: SqliteStatement;
  readonly startTurn: SqliteStatement;
  readonly insertReplyPart: SqliteStatement;
  readonly countReplyPart: SqliteStatement;
  readonly replyTurns: SqliteStatement;
  readonly countReplyParts: SqliteStatement;
  readonly appendSteered: SqliteStatement;
  readonly rewind: SqliteStatement;
}

/**
 * Per-turn Code message text for message search: one row for the prompt and
 * one for the reply of every provider turn, keyed by the turn's operation. The
 * prompt row also holds what the person sent into the turn while it ran.
 *
 * The text itself lives in the evidence store, one row per streamed burst, so
 * a word can straddle two rows. The reply keeps one row per burst too, in
 * `checkout_transcript_reply_part_projection`, up to the parts the conversation
 * shows; every reader joins them in arrival order (`checkoutTranscriptText`),
 * which is what lets a search match across a burst boundary. Keeping the
 * reply joined in its turn row made each burst rewrite the whole reply, so
 * the WAL written per burst grew with the reply's length. Rebuildable from
 * the operation journal: every event names the evidence it carries, and
 * evidence rows outlive a projection reset.
 *
 * Derived: nothing but message search reads it, so a failing apply holds this
 * view back instead of rolling back the turn that journaled the event. It is
 * applied in batches after the append commits; every reader of its tables
 * flushes first.
 */
export class CheckoutTranscriptSearchProjection implements Projection {
  readonly name = "code-transcript-search";
  readonly dependencies: ReadonlyArray<string> = ["aggregate-heads"];
  readonly derived = true as const;
  readonly batched = true as const;
  readonly aggregateTypes: ReadonlyArray<string> = [
    THREAD_PROTOCOL.checkoutOperation,
    THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
  ];
  #statements = new WeakMap<SqliteConnection, Statements>();

  reset(connection: SqliteConnection): void {
    connection.exec(`
      DELETE FROM checkout_transcript_reply_part_projection;
      DELETE FROM checkout_transcript_search_projection;
    `);
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    const steered = threadMessageSteeredFrom(event);
    if (steered !== undefined) {
      if (steered.mode !== THREAD_ROUTE.checkout) return;
      this.#statementsFor(connection).appendSteered.run(
        steered.body,
        steered.body.toLowerCase(),
        event.globalSequence,
        steered.turnKey,
        String(steered.threadId),
        event.globalSequence,
      );
      return;
    }
    if (event.eventName !== CODE_OPERATION_EVENT_RECORDED || event.eventVersion !== 1) return;
    let frame: ReturnType<typeof decodeCodeOperationEventFrame>;
    try {
      frame = decodeCodeOperationEventFrame(event.payload);
    } catch {
      // The conversation read skips a frame that no longer decodes; search
      // matches what that read shows.
      return;
    }
    if (String(frame.operationId) !== String(event.aggregateId)) return;
    const statements = this.#statementsFor(connection);
    const operationId = String(frame.operationId);
    const threadId = String(frame.threadId);
    const sequence = event.globalSequence;
    if (frame.event.kind === "conversation-turn-started") {
      const prompt = readEvidence(statements, frame.event.prompt);
      statements.startTurn.run(
        operationId,
        "user",
        threadId,
        sequence,
        prompt,
        prompt.toLowerCase(),
        sequence,
      );
      statements.startTurn.run(operationId, "assistant", threadId, sequence, "", "", sequence);
      return;
    }
    if (frame.event.kind === "provider-content" && frame.event.channel === "message") {
      const part = readEvidence(statements, frame.event.content);
      if (part.length === 0) return;
      // The part row goes in first, while the turn row still says whether
      // this event is new and under the cap; the count then records it.
      statements.insertReplyPart.run(
        operationId,
        sequence,
        threadId,
        part,
        part.toLowerCase(),
        operationId,
        threadId,
        sequence,
        MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS,
      );
      statements.countReplyPart.run(
        sequence,
        operationId,
        threadId,
        sequence,
        MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS,
      );
      return;
    }
    if (
      frame.event.kind === "operation-result" &&
      frame.event.result.kind === "thread-rewound" &&
      frame.event.result.scope !== "files"
    ) {
      // As the conversation read does: a rewind removes the turns that
      // started from its first removed turn up to the rewind itself. Turns
      // sent after it are the thread's own again.
      statements.rewind.run(
        threadId,
        String(frame.event.result.fromOperationId),
        threadId,
        sequence,
      );
    }
  }

  /**
   * A flush's events, with each run of reply bursts written as one INSERT of
   * part rows and one UPDATE of the turn rows, whatever its length. The rows
   * are the ones `apply` writes one burst at a time.
   */
  applyBatch(connection: SqliteConnection, events: ReadonlyArray<EventEnvelope>): void {
    applyInBurstRuns(
      events,
      WRITES_FOR,
      (bursts) => this.#writeReplyBursts(connection, bursts),
      (event) => this.apply(connection, event),
    );
  }

  #writeReplyBursts(connection: SqliteConnection, bursts: ReadonlyArray<CodeReplyBurst>): void {
    const statements = this.#statementsFor(connection);
    const textOf = readBurstTexts(connection, bursts);
    const turns = new Map(
      (
        statements.replyTurns.all(
          JSON.stringify([...new Set(bursts.map((burst) => burst.operationId))]),
        ) as ReadonlyArray<{
          readonly operation_id: string;
          readonly thread_id: string;
          readonly part_count: number;
          readonly last_sequence: number;
        }>
      ).map((row) => [
        row.operation_id,
        {
          threadId: row.thread_id,
          parts: row.part_count,
          lastSequence: row.last_sequence,
          changed: false,
        },
      ]),
    );
    const parts: Array<ReadonlyArray<unknown>> = [];
    for (const burst of bursts) {
      const part = textOf(burst);
      const turn = turns.get(burst.operationId);
      // As `apply`: no text, a turn of another thread, a burst already
      // counted, or a reply at its cap adds nothing.
      if (
        part.length === 0 ||
        turn === undefined ||
        turn.threadId !== burst.threadId ||
        turn.lastSequence >= burst.sequence ||
        turn.parts >= MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS
      ) {
        continue;
      }
      parts.push([burst.operationId, burst.sequence, burst.threadId, part, part.toLowerCase()]);
      turn.parts += 1;
      turn.lastSequence = burst.sequence;
      turn.changed = true;
    }
    if (parts.length === 0) return;
    insertRowsInOrder(
      connection,
      "checkout_transcript_reply_part_projection (operation_id, sequence, thread_id, body_text, search_text)",
      5,
      parts,
    );
    statements.countReplyParts.run(
      JSON.stringify(
        [...turns]
          .filter(([, turn]) => turn.changed)
          .map(([operationId, turn]) => [operationId, turn.parts, turn.lastSequence]),
      ),
    );
  }

  #statementsFor(connection: SqliteConnection): Statements {
    const cached = this.#statements.get(connection);
    if (cached !== undefined) return cached;
    const statements: Statements = {
      evidence: connection.prepare(`
        SELECT body_text, digest, byte_length
        FROM checkout_evidence_content_store
        WHERE content_id = ?
      `),
      startTurn: connection.prepare(`
        INSERT INTO checkout_transcript_search_projection (
          operation_id, content_role, thread_id, start_sequence, part_count, rewound,
          body_text, search_text, last_sequence
        ) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?)
        ON CONFLICT (operation_id, content_role) DO NOTHING
      `),
      // `last_sequence < ?` keeps a replayed event from adding its text twice.
      insertReplyPart: connection.prepare(`
        INSERT INTO checkout_transcript_reply_part_projection (
          operation_id, sequence, thread_id, body_text, search_text
        )
        SELECT ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM checkout_transcript_search_projection
          WHERE operation_id = ?
            AND content_role = 'assistant'
            AND thread_id = ?
            AND last_sequence < ?
            AND part_count < ?
        )
      `),
      countReplyPart: connection.prepare(`
        UPDATE checkout_transcript_search_projection
        SET part_count = part_count + 1,
            last_sequence = ?
        WHERE operation_id = ?
          AND content_role = 'assistant'
          AND thread_id = ?
          AND last_sequence < ?
          AND part_count < ?
      `),
      replyTurns: connection.prepare(`
        SELECT operation_id, thread_id, part_count, last_sequence
        FROM checkout_transcript_search_projection
        WHERE content_role = 'assistant'
          AND operation_id IN (SELECT value FROM json_each(?))
      `),
      countReplyParts: connection.prepare(`
        UPDATE checkout_transcript_search_projection
        SET part_count = json_extract(turn.value, '$[1]'),
            last_sequence = json_extract(turn.value, '$[2]')
        FROM json_each(?) AS turn
        WHERE operation_id = json_extract(turn.value, '$[0]')
          AND content_role = 'assistant'
      `),
      // What the person sent into the running turn, on a line of its own.
      appendSteered: connection.prepare(`
        UPDATE checkout_transcript_search_projection
        SET body_text = body_text || char(10) || ?,
            search_text = search_text || char(10) || ?,
            last_sequence = ?
        WHERE operation_id = ?
          AND content_role = 'user'
          AND thread_id = ?
          AND last_sequence < ?
      `),
      rewind: connection.prepare(`
        UPDATE checkout_transcript_search_projection
        SET rewound = 1
        WHERE thread_id = ?
          AND start_sequence >= (
            SELECT start_sequence FROM checkout_transcript_search_projection
            WHERE operation_id = ? AND content_role = 'user' AND thread_id = ?
          )
          AND start_sequence < ?
      `),
    };
    this.#statements.set(connection, statements);
    return statements;
  }
}

/**
 * SQL for a turn row's whole text: the prompt row's own text, or the reply's
 * burst rows joined in arrival order. `column` is `body_text` or
 * `search_text`; `alias` names a `checkout_transcript_search_projection` row and
 * may be the null side of an outer join, which yields null.
 *
 * The parts are joined by a window over the whole reply, not by
 * `group_concat(… ORDER BY …)`: that form needs SQLite 3.44, and under Bun on
 * macOS the host runs on the system's SQLite. On the macOS 15 CI runner the
 * development host could not start with it, and SQLite 3.43.2 refuses it as a
 * syntax error.
 */
export function checkoutTranscriptText(alias: string, column: "body_text" | "search_text"): string {
  return `CASE ${alias}.content_role
    WHEN 'assistant' THEN coalesce((
      SELECT group_concat(part.${column}, '') OVER (
        ORDER BY part.sequence ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
      )
      FROM checkout_transcript_reply_part_projection AS part
      WHERE part.operation_id = ${alias}.operation_id
      LIMIT 1
    ), '')
    ELSE ${alias}.${column}
  END`;
}

/**
 * The evidence text a reference names, or nothing when the row is gone or no
 * longer matches the reference: the conversation read shows no text then.
 */
function readEvidence(statements: Statements, reference: CodeEvidenceReference): string {
  const row = statements.evidence.get(reference.contentId) as
    | { readonly body_text: string; readonly digest: string; readonly byte_length: number }
    | undefined;
  if (row === undefined) return "";
  if (row.digest !== reference.digest || row.byte_length !== reference.byteLength) return "";
  return row.body_text;
}

export interface CheckoutTranscriptSearchMatch {
  readonly threadId: ThreadId;
  readonly operationId: CodeOperationId;
  readonly snippet: string;
  readonly matchRanges: ReadonlyArray<{ readonly start: number; readonly end: number }>;
}

export interface CheckoutTranscriptSearchRows {
  readonly matches: ReadonlyArray<CheckoutTranscriptSearchMatch>;
  readonly truncated: boolean;
}

/**
 * One match per provider turn whose prompt or reply holds the needle, among
 * the threads the caller may list, newest thread first and oldest turn first
 * within it. Listing authority is applied in the query, before the cap, so
 * `truncated` counts only matches the caller may see.
 */
export function searchCheckoutTranscript(
  connection: SqliteConnection,
  query: string,
  visibleThreadIds: ReadonlySet<string>,
  limit: number = MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS,
): CheckoutTranscriptSearchRows {
  const normalized = normalizeSearchText(query);
  if (normalized.length === 0 || limit <= 0 || visibleThreadIds.size === 0) {
    return { matches: [], truncated: false };
  }
  const pattern = escapeLikePattern(normalized);
  flushDerivedViews(connection);
  const rows = connection
    .prepare(`
      SELECT search.thread_id, search.operation_id,
        ${checkoutTranscriptText("search", "body_text")} AS body_text
      FROM checkout_transcript_search_projection AS search
      INNER JOIN thread_projection AS thread
        ON thread.stream = 'thread.checkout' AND thread.thread_id = search.thread_id
      WHERE search.rewound = 0
        AND ${checkoutTranscriptText("search", "search_text")} LIKE '%' || ? || '%' ESCAPE '\\'
        AND search.thread_id IN (SELECT value FROM json_each(?))
        AND NOT (
          search.content_role = 'assistant'
          AND EXISTS (
            SELECT 1 FROM checkout_transcript_search_projection AS prompt
            WHERE prompt.operation_id = search.operation_id
              AND prompt.content_role = 'user'
              AND prompt.search_text LIKE '%' || ? || '%' ESCAPE '\\'
          )
        )
      ORDER BY thread.updated_at DESC, thread.thread_id ASC, search.start_sequence ASC
      LIMIT ?
    `)
    .all(pattern, JSON.stringify([...visibleThreadIds]), pattern, limit + 1) as ReadonlyArray<{
    readonly thread_id: string;
    readonly operation_id: string;
    readonly body_text: string;
  }>;
  return {
    truncated: rows.length > limit,
    matches: rows.slice(0, limit).map((row) => {
      const clipped = clipTranscriptSearchSnippet(row.body_text, normalized);
      return {
        threadId: decodeThreadId(row.thread_id),
        operationId: decodeCodeOperationId(row.operation_id),
        snippet: clipped.snippet,
        matchRanges: clipped.matchRanges,
      };
    }),
  };
}
