import { MAX_HELD_STREAM_BLANK_LINES } from "./heldStream";

/**
 * How much one live answer carries before it ends. The reader opens it again
 * at once from its cursor, so no single answer, and nothing that sits between
 * the two ends of it, lives as long as a very long turn.
 */
export const MAX_LIVE_OPERATION_FRAMES = 1_000;
export const MAX_LIVE_OPERATION_BYTES = 4 * 1024 * 1024;

/** One read of an operation's journal, already in the lines its caller gets. */
export interface CodeOperationEventBatch {
  readonly lines: ReadonlyArray<string>;
  /** The last frame's cursor, or the one the read started from when it found none. */
  readonly cursor: number;
  /** One of the frames ended the operation. */
  readonly ended: boolean;
}

/**
 * An operation's frames as newline-delimited JSON, each sent when it is
 * journaled, for as long as a turn runs under the operation.
 *
 * Every read waits in the host for the next frame, so nothing here polls. A
 * read that waited in vain becomes a blank line: a reader skips it, and learns
 * from it that this computer is still there. The body ends after the frame
 * that ended the operation, when no turn holds the operation any more, when
 * the answer has carried its share or been quiet for its share, and when a
 * read refuses. A refusal can no longer become a status here, so the reader
 * asks again from its cursor and gets the status then.
 */
export function codeOperationLiveBody(input: {
  /** What the first read found, made before the answer so a refusal keeps its status. */
  readonly opening: CodeOperationEventBatch;
  /** Reads after a cursor. With a signal it may wait for the next frame. */
  readonly read: (
    afterCursor: number,
    signal: AbortSignal | undefined,
  ) => Promise<CodeOperationEventBatch>;
  /** Whether a read that finds nothing waits, because a turn still runs. */
  readonly holdsRead: () => boolean;
  readonly signal: AbortSignal;
  /** The body has ended, whichever way. */
  readonly onEnd: () => void;
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const cancelled = new AbortController();
  const signal = AbortSignal.any([input.signal, cancelled.signal]);
  let opening: CodeOperationEventBatch | undefined = input.opening;
  let cursor = input.opening.cursor;
  let sentFrames = 0;
  let sentBytes = 0;
  let blankLines = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const close = () => {
        // A cancelled body is closed already, and closing it again throws.
        if (!cancelled.signal.aborted) controller.close();
        input.onEnd();
      };
      const first = opening;
      opening = undefined;
      try {
        // Asked before the read: once no turn holds the operation its last
        // frame is journaled, so a read that then finds nothing is the end.
        const holds = input.holdsRead();
        const batch = first ?? (await input.read(cursor, holds ? signal : undefined));
        if (signal.aborted) return close();
        cursor = batch.cursor;
        if (batch.lines.length === 0) {
          if (first === undefined && !holds) return close();
          controller.enqueue(encoder.encode("\n"));
          blankLines += 1;
          if (blankLines >= MAX_HELD_STREAM_BLANK_LINES) close();
          return;
        }
        blankLines = 0;
        const chunk = encoder.encode(batch.lines.join(""));
        controller.enqueue(chunk);
        sentFrames += batch.lines.length;
        sentBytes += chunk.byteLength;
        if (
          batch.ended ||
          sentFrames >= MAX_LIVE_OPERATION_FRAMES ||
          sentBytes >= MAX_LIVE_OPERATION_BYTES
        ) {
          close();
        }
      } catch {
        close();
      }
    },
    cancel() {
      cancelled.abort();
      input.onEnd();
    },
  });
}
