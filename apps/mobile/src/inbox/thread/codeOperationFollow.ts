import { followMobileCodeOperation, type MobileRemoteTransport } from "@octant/client-runtime";
import {
  INITIAL_LIVE_REFRESH_PACE,
  RECONNECTING_AFTER_FAILURES,
  nextLiveRefreshPace,
} from "../threadRefreshPolicy";
import { foldOperationFrames } from "./codeLiveTurn";
import { waitForDelayOrWake, waitForForeground } from "./foregroundWaits";
import { watchForSilence } from "./silence";

/** The host answers at most this many frames per read, so a full read means more waits. */
const FRAMES_PER_READ = 100;

/**
 * The wait after a read that brought frames. The computer holds a read with
 * nothing new open for a few seconds, so asking again this soon follows the
 * words as they are written and cannot turn into a run of empty reads.
 */
const NEXT_FRAMES_DELAY_MS = 100;

/**
 * Follows one running Code turn by reading its operation frames after a
 * cursor: soon again while they arrive, and on the live cadence while nothing
 * does. The reply text arrives with the frames, so the
 * turn grows without reading the conversation window; `onNeedsRead` asks the
 * caller to read it when a frame changed something the frames do not carry,
 * and again when the host cannot continue the replay. It stops at the turn's
 * end (`onEnded`), on a host without the route (`onUnsupported`), and when
 * aborted; it waits while the app is in the background and resumes from the
 * same cursor.
 */
export async function runCodeOperationFollow(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly operationId: string;
  readonly signal: AbortSignal;
  readonly onText: (text: string) => void;
  readonly onNeedsRead: () => void;
  readonly onEnded: () => void;
  readonly onUnsupported: () => void;
  /** Whether the frames are arriving; false after repeated failures, when reads take over. */
  readonly onFollowing: (following: boolean) => void;
}): Promise<void> {
  const { transport, threadId, operationId, signal } = input;
  let cursor = 0;
  let text: string | undefined = "";
  let pace = INITIAL_LIVE_REFRESH_PACE;
  while (!signal.aborted) {
    if (!(await waitForForeground(signal))) return;
    let caughtUp = true;
    let arriving = false;
    const read = new AbortController();
    const forwardAbort = () => read.abort();
    signal.addEventListener("abort", forwardAbort, { once: true });
    const silence = watchForSilence(() => read.abort());
    try {
      const followed = await followMobileCodeOperation(
        transport,
        threadId,
        operationId,
        cursor,
        read.signal,
        silence.heard,
      );
      if (signal.aborted) return;
      if (followed.status === "unsupported") {
        input.onFollowing(false);
        input.onUnsupported();
        return;
      }
      if (followed.status === "snapshot-required") {
        // The replay restarts from its beginning on a fresh read of the turn.
        cursor = 0;
        text = "";
        input.onNeedsRead();
        pace = nextLiveRefreshPace(pace, "changed");
      } else {
        const folded = foldOperationFrames(text, followed.frames);
        cursor = followed.cursor;
        if (folded.text !== undefined && folded.text !== text) input.onText(folded.text);
        text = folded.text;
        input.onFollowing(true);
        if (folded.needsRead || folded.ended) input.onNeedsRead();
        if (folded.ended) {
          // The window read takes over: left true, a failed or lagging read of
          // the ended turn would leave it showing as running with no reads.
          input.onFollowing(false);
          input.onEnded();
          return;
        }
        arriving = followed.frames.length > 0;
        pace = nextLiveRefreshPace(pace, arriving ? "changed" : "unchanged");
        caughtUp = followed.frames.length < FRAMES_PER_READ;
      }
    } catch {
      if (signal.aborted) return;
      pace = nextLiveRefreshPace(pace, "failed");
      // The window read takes over while the stream is failing, so the screen
      // keeps its own reconnecting notice.
      if (pace.failures >= RECONNECTING_AFTER_FAILURES) input.onFollowing(false);
    } finally {
      silence.stop();
      signal.removeEventListener("abort", forwardAbort);
    }
    if (!caughtUp) continue;
    if (!(await waitForDelayOrWake(signal, arriving ? NEXT_FRAMES_DELAY_MS : pace.delayMs))) return;
  }
}
