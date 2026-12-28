import {
  MAX_FOLDER_TURN_STREAM_FRAME_BYTES,
  FolderTurnStreamFrame,
  decodeHostAnswer,
} from "@octant/contracts";
import { iterateNdjsonLineBatches } from "./ndjsonStream";

/**
 * A folder thread's live frames from an already opened answer, those of one
 * arriving chunk together. Shared by the window's client and the phone, so
 * both refuse the same things: another media type, a line that is too heavy
 * or no frame, a frame of another thread, and a sequence that does not grow.
 * `invalid` makes the caller's own error of the reason. Blank lines, which a
 * quiet host sends to say it is still there, are only told to `onBytes`.
 */
export async function* iterateFolderTurnNdjson(
  response: Response,
  input: {
    readonly threadId: string;
    readonly afterSequence: number;
    readonly signal: AbortSignal;
    readonly invalid: (message: string) => Error;
    readonly onBytes?: () => void;
  },
): AsyncGenerator<ReadonlyArray<FolderTurnStreamFrame>> {
  if (response.headers.get("content-type")?.split(";", 1)[0] !== "application/x-ndjson") {
    throw input.invalid("Turn stream response is invalid.");
  }
  if (!response.body) return;
  let lastSequence = input.afterSequence;
  const decodeFrame = decodeHostAnswer(FolderTurnStreamFrame);
  for await (const lines of iterateNdjsonLineBatches(response.body, {
    signal: input.signal,
    maxLineBytes: MAX_FOLDER_TURN_STREAM_FRAME_BYTES,
    onLineTooLarge: () => input.invalid("Turn stream frame is too large."),
    ...(input.onBytes === undefined ? {} : { onBytes: input.onBytes }),
  })) {
    const frames: FolderTurnStreamFrame[] = [];
    let refused: string | undefined;
    for (const line of lines) {
      if (line.trim() === "") continue;
      let frame: FolderTurnStreamFrame;
      try {
        frame = decodeFrame(JSON.parse(line));
      } catch {
        refused = "Turn stream frame is invalid.";
        break;
      }
      const cursorRegressed =
        frame.kind === "snapshot-required" ? false : frame.sequence <= lastSequence;
      if (String(frame.threadId) !== input.threadId || cursorRegressed) {
        refused = "Turn stream cursor is invalid.";
        break;
      }
      lastSequence = frame.sequence;
      frames.push(frame);
    }
    // The frames before the refused one were whole, and are handed over first.
    if (frames.length > 0) yield frames;
    if (refused !== undefined) throw input.invalid(refused);
  }
}
