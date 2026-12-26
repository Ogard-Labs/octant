import {
  MAX_WORK_TURN_STREAM_FRAME_BYTES,
  WorkTurnStreamFrame,
  decodeHostAnswer,
} from "@octant/contracts";
import { iterateNdjsonLineBatches } from "./ndjsonStream";

/**
 * A Work thread's live frames from an already opened answer, those of one
 * arriving chunk together. Shared by the window's client and the phone, so
 * both refuse the same things: another media type, a line that is too heavy
 * or no frame, a frame of another thread, and a sequence that does not grow.
 * `invalid` makes the caller's own error of the reason. Blank lines, which a
 * quiet host sends to say it is still there, are only told to `onBytes`.
 */
export async function* iterateWorkTurnNdjson(
  response: Response,
  input: {
    readonly threadId: string;
    readonly afterSequence: number;
    readonly signal: AbortSignal;
    readonly invalid: (message: string) => Error;
    readonly onBytes?: () => void;
  },
): AsyncGenerator<ReadonlyArray<WorkTurnStreamFrame>> {
  if (response.headers.get("content-type")?.split(";", 1)[0] !== "application/x-ndjson") {
    throw input.invalid("Work turn stream response is invalid.");
  }
  if (!response.body) return;
  let lastSequence = input.afterSequence;
  const decodeFrame = decodeHostAnswer(WorkTurnStreamFrame);
  for await (const lines of iterateNdjsonLineBatches(response.body, {
    signal: input.signal,
    maxLineBytes: MAX_WORK_TURN_STREAM_FRAME_BYTES,
    onLineTooLarge: () => input.invalid("Work turn stream frame is too large."),
    ...(input.onBytes === undefined ? {} : { onBytes: input.onBytes }),
  })) {
    const frames: WorkTurnStreamFrame[] = [];
    let refused: string | undefined;
    for (const line of lines) {
      if (line.trim() === "") continue;
      let frame: WorkTurnStreamFrame;
      try {
        frame = decodeFrame(JSON.parse(line));
      } catch {
        refused = "Work turn stream frame is invalid.";
        break;
      }
      const cursorRegressed =
        frame.kind === "snapshot-required" ? false : frame.sequence <= lastSequence;
      if (String(frame.threadId) !== input.threadId || cursorRegressed) {
        refused = "Work turn stream cursor is invalid.";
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
