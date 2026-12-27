import {
  MAX_CHAT_NDJSON_LINE_BYTES,
  ChatEventFrame,
  type ChatThreadId,
  decodeHostAnswer,
} from "@octant/contracts";
import { iterateNdjsonLineBatches } from "./ndjsonStream";

export class ChatNdjsonFailure extends Error {
  readonly category: "unavailable" | "invalid";

  constructor(category: ChatNdjsonFailure["category"], message: string) {
    super(message);
    this.name = "ChatNdjsonFailure";
    this.category = category;
  }
}

/**
 * Iterate Chat event NDJSON from an already-opened Response body.
 * Shared by local ChatClient and mobile remote subscribe.
 */
export async function* iterateChatEventNdjson(
  response: Response,
  threadId: ChatThreadId,
  afterSequence: number,
  signal: AbortSignal,
): AsyncGenerator<ChatEventFrame> {
  for await (const frames of iterateChatEventNdjsonBatches(
    response,
    threadId,
    afterSequence,
    signal,
  )) {
    yield* frames;
  }
}

/** The same frames, with those of one arriving chunk together, so a backlog is drawn once. */
export async function* iterateChatEventNdjsonBatches(
  response: Response,
  threadId: ChatThreadId,
  afterSequence: number,
  signal: AbortSignal,
): AsyncGenerator<ReadonlyArray<ChatEventFrame>> {
  if (response.body === null) return;
  let lastSequence = afterSequence;
  const decodeFrame = decodeHostAnswer(ChatEventFrame);
  for await (const lines of iterateNdjsonLineBatches(response.body, {
    signal,
    maxLineBytes: MAX_CHAT_NDJSON_LINE_BYTES,
    onLineTooLarge: malformedNdjson,
  })) {
    const frames: ChatEventFrame[] = [];
    let malformed = false;
    for (const line of lines) {
      if (line.length === 0) continue;
      let frame: ChatEventFrame;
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

function malformedNdjson(): ChatNdjsonFailure {
  return new ChatNdjsonFailure("unavailable", "The thread service returned an invalid response.");
}
