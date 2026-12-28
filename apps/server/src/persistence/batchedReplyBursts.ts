import type { CodeEvidenceReference, EventEnvelope } from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import type { SqliteConnection } from "./sqlitePort";

/**
 * A flush writes the streamed reply bursts of checkout turns together: the two
 * search views write one statement per table for a run of bursts, not one per
 * burst. Their rows must be exactly the rows `apply` writes one burst at a
 * time, since a rebuild still goes through `apply`.
 */
export interface CodeReplyBurst {
  readonly operationId: string;
  readonly threadId: string;
  readonly sequence: number;
  readonly content: CodeEvidenceReference;
}

/**
 * Sorts an event for a view's batch apply: a Code reply burst; a frame the
 * view's `apply` writes nothing for, which a run of bursts may skip; or
 * `undefined` for an event `apply` must handle in its place. `writesFor`
 * names the other frame kinds the view writes rows for.
 */
export function codeReplyBurstOf(
  event: EventEnvelope,
  writesFor: ReadonlySet<string>,
): CodeReplyBurst | "writes-nothing" | undefined {
  if (
    event.eventName !== "thread.checkout.operation-event-recorded@1" ||
    event.eventVersion !== 1
  ) {
    return undefined;
  }
  let frame: ReturnType<typeof decodeCodeOperationEventFrame>;
  try {
    frame = decodeCodeOperationEventFrame(event.payload);
  } catch {
    return "writes-nothing";
  }
  if (String(frame.operationId) !== String(event.aggregateId)) return "writes-nothing";
  if (frame.event.kind === "provider-content") {
    return frame.event.channel === "message"
      ? {
          operationId: String(frame.operationId),
          threadId: String(frame.threadId),
          sequence: event.globalSequence,
          content: frame.event.content,
        }
      : "writes-nothing";
  }
  return writesFor.has(frame.event.kind) ? undefined : "writes-nothing";
}

/**
 * Splits `events` into runs of reply bursts, written by `writeBursts`, and
 * the events between them, applied one at a time by `apply`.
 */
export function applyInBurstRuns(
  events: ReadonlyArray<EventEnvelope>,
  writesFor: ReadonlySet<string>,
  writeBursts: (bursts: ReadonlyArray<CodeReplyBurst>) => void,
  apply: (event: EventEnvelope) => void,
): void {
  let bursts: Array<CodeReplyBurst> = [];
  for (const event of events) {
    const burst = codeReplyBurstOf(event, writesFor);
    if (burst === "writes-nothing") continue;
    if (burst !== undefined) {
      bursts.push(burst);
      continue;
    }
    if (bursts.length > 0) writeBursts(bursts);
    bursts = [];
    apply(event);
  }
  if (bursts.length > 0) writeBursts(bursts);
}

/**
 * The text each burst's evidence holds, read in one statement; a row that is
 * gone or no longer matches its reference reads as no text, as `apply` reads it.
 */
export function readBurstTexts(
  connection: SqliteConnection,
  bursts: ReadonlyArray<CodeReplyBurst>,
): (burst: CodeReplyBurst) => string {
  const rows = connection
    .prepare(`
      SELECT content_id, body_text, digest, byte_length
      FROM checkout_evidence_content_store
      WHERE content_id IN (SELECT value FROM json_each(?))
    `)
    .all(JSON.stringify([...new Set(bursts.map((burst) => String(burst.content.contentId)))]));
  const byId = new Map(
    (
      rows as ReadonlyArray<{
        readonly content_id: string;
        readonly body_text: string;
        readonly digest: string;
        readonly byte_length: number;
      }>
    ).map((row) => [row.content_id, row]),
  );
  return ({ content }) => {
    const row = byId.get(String(content.contentId));
    if (row === undefined) return "";
    if (row.digest !== content.digest || row.byte_length !== content.byteLength) return "";
    return row.body_text;
  };
}

const MAX_ROWS_PER_STATEMENT = 256;

/**
 * Inserts `rows` in order, 256 to a statement, so each row gets the rowid it
 * gets when inserted on its own. Every value is bound as a parameter, as a
 * one-row INSERT binds it: text sent through JSON comes back with other bytes
 * for a lone surrogate. The row count is rounded up to a power of two and
 * padded with rows the statement leaves out, so a few prepared statements
 * serve every count.
 */
export function insertRowsInOrder(
  connection: SqliteConnection,
  into: string,
  columns: number,
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): void {
  for (let start = 0; start < rows.length; start += MAX_ROWS_PER_STATEMENT) {
    const slice = rows.slice(start, start + MAX_ROWS_PER_STATEMENT);
    let size = 8;
    while (size < slice.length) size *= 2;
    const row = `(${Array.from({ length: columns + 1 }, () => "?").join(", ")})`;
    const selected = Array.from({ length: columns }, (_, index) => `column${index + 2}`);
    const parameters: Array<unknown> = [];
    for (let index = 0; index < size; index += 1) {
      const values = slice[index];
      if (values === undefined) {
        parameters.push(...Array.from({ length: columns + 1 }, () => null));
      } else {
        parameters.push(index, ...values);
      }
    }
    connection
      .prepare(`
        INSERT INTO ${into}
        SELECT ${selected.join(", ")}
        FROM (VALUES ${Array.from({ length: size }, () => row).join(", ")})
        WHERE column1 IS NOT NULL
        ORDER BY column1
      `)
      .run(...parameters);
  }
}
