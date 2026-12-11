import {
  MAX_CHAT_NDJSON_LINE_BYTES,
  ChatEventFrame,
  type ChatThreadId,
  decodeHostAnswer,
} from "@octant/contracts";
import { iterateNdjsonLines } from "./ndjsonStream";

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
  if (response.body === null) return;
  let lastSequence = afterSequence;
  const decodeFrame = decodeHostAnswer(ChatEventFrame);
  for await (const line of iterateNdjsonLines(response.body, {
    signal,
    maxLineBytes: MAX_CHAT_NDJSON_LINE_BYTES,
    onLineTooLarge: malformedNdjson,
  })) {
    if (line.length === 0) continue;
    let frame: ChatEventFrame;
    try {
      frame = decodeFrame(JSON.parse(line));
    } catch {
      throw malformedNdjson();
    }
    if (String(frame.threadId) !== String(threadId)) {
      throw malformedNdjson();
    }
    // Sequences are journal-wide global sequences, so per-thread frames are
    // legitimately sparse whenever other aggregates append events in between.
    // Only regressions and duplicates indicate a malformed replay.
    if (frame.sequence <= lastSequence) {
      throw malformedNdjson();
    }
    lastSequence = frame.sequence;
    yield frame;
  }
}

function malformedNdjson(): ChatNdjsonFailure {
  return new ChatNdjsonFailure("unavailable", "Chat service returned an invalid response.");
}
