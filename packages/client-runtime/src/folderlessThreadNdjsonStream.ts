import {
  MAX_FOLDERLESS_NDJSON_LINE_BYTES,
  FolderlessThreadEventFrame,
  type ThreadId,
  decodeHostAnswer,
} from "@octant/contracts";
import { iterateNdjsonLineBatches } from "./ndjsonStream";

export class FolderlessThreadNdjsonFailure extends Error {
  readonly category: "unavailable" | "invalid";

  constructor(category: FolderlessThreadNdjsonFailure["category"], message: string) {
    super(message);
    this.name = "FolderlessThreadNdjsonFailure";
    this.category = category;
  }
}

/**
 * Iterate Chat event NDJSON from an already-opened Response body.
 * Shared by local FolderlessThreadClient and mobile remote subscribe.
 */
export async function* iterateFolderlessThreadEventNdjson(
  response: Response,
  threadId: ThreadId,
  afterSequence: number,
  signal: AbortSignal,
): AsyncGenerator<FolderlessThreadEventFrame> {
  for await (const frames of iterateFolderlessThreadEventNdjsonBatches(
    response,
    threadId,
    afterSequence,
    signal,
  )) {
    yield* frames;
  }
}

/** The same frames, with those of one arriving chunk together, so a backlog is drawn once. */
export async function* iterateFolderlessThreadEventNdjsonBatches(
  response: Response,
  threadId: ThreadId,
  afterSequence: number,
  signal: AbortSignal,
): AsyncGenerator<ReadonlyArray<FolderlessThreadEventFrame>> {
  if (response.body === null) return;
  let lastSequence = afterSequence;
  const decodeFrame = decodeHostAnswer(FolderlessThreadEventFrame);
  for await (const lines of iterateNdjsonLineBatches(response.body, {
    signal,
    maxLineBytes: MAX_FOLDERLESS_NDJSON_LINE_BYTES,
    onLineTooLarge: malformedNdjson,
  })) {
    const frames: FolderlessThreadEventFrame[] = [];
    let malformed = false;
    for (const line of lines) {
      if (line.length === 0) continue;
      let frame: FolderlessThreadEventFrame;
      try {
        frame = decodeFrame(JSON.parse(line));
      } catch {
        malformed = true;
        break;
      }
      // Sequences are journal-wide global sequences, so per-thread frames are
      // legitimately sparse whenever other aggregates append events in between.
      // Only regressions and duplicates indicate a malformed replay.
      if (String(frame.threadId) !== String(threadId) || frame.sequence <= lastSequence) {
        malformed = true;
        break;
      }
      lastSequence = frame.sequence;
      frames.push(frame);
    }
    // The frames before a malformed line were whole, and are handed over first.
    if (frames.length > 0) yield frames;
    if (malformed) throw malformedNdjson();
  }
}

function malformedNdjson(): FolderlessThreadNdjsonFailure {
  return new FolderlessThreadNdjsonFailure(
    "unavailable",
    "The thread service returned an invalid response.",
  );
}
