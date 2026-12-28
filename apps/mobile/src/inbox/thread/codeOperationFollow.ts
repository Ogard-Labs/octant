import { followMobileCodeOperation, type MobileRemoteTransport } from "@octant/client-runtime";
import type { CodeOperationStreamFrame } from "@octant/contracts/code-operation-events";
import {
  INITIAL_LIVE_REFRESH_PACE,
  RECONNECTING_AFTER_FAILURES,
  nextLiveRefreshPace,
} from "../threadRefreshPolicy";
import { foldOperationFrames } from "./codeLiveTurn";
import { waitForDelayOrWake, waitForForeground } from "./foregroundWaits";
import { openHeldRead } from "./heldRead";
import { paceReply } from "./replyPace";
import { t } from "../../language/translate";

/**
 * The most frames a computer without the live answer gives per read, so a read
 * that brought as many has more behind it. A live answer ends after ten times
 * as many, for the same reason.
 */
const FRAMES_PER_READ = 100;

/**
 * The wait after a read that brought frames and ended. A computer without the
 * live answer gives what it has and closes, and holds a read with nothing new
 * open for a few seconds, so asking again this soon follows the words as they
 * are written and cannot turn into a run of empty reads.
 */
const NEXT_FRAMES_DELAY_MS = 100;

/** How far a turn's frames were followed, kept so another follow goes on from there. */
export interface CodeFollowPlace {
  readonly cursor: number;
  /** The reply those frames built; undefined once one came without its text. */
  readonly text: string | undefined;
}

export const CODE_FOLLOW_START: CodeFollowPlace = { cursor: 0, text: "" };

/**
 * Follows one running checkout turn by its operation frames after a cursor. The
 * computer keeps the answer open and sends each frame as it is journaled; one
 * that cannot answers with a batch and is asked again. The reply text arrives
 * with the frames, so the turn grows without reading the conversation window:
 * its first words show at once, and what follows is gathered so the reply is
 * drawn a few times a second and a backlog once. `onNeedsRead` asks the caller
 * to read the conversation when a frame changed something the frames do not
 * carry, and again when the host cannot continue the replay.
 *
 * It stops at the turn's end (`onEnded`), on a host without the route
 * (`onUnsupported`), and when aborted; it gives its read up while the app is
 * in the background and resumes from the same cursor.
 */
export async function runCodeOperationFollow(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly operationId: string;
  readonly signal: AbortSignal;
  /** Where an earlier follow of this turn stopped. */
  readonly from?: CodeFollowPlace;
  readonly onPlace?: (place: CodeFollowPlace) => void;
  readonly onText: (text: string) => void;
  readonly onNeedsRead: () => void;
  readonly onEnded: () => void;
  readonly onUnsupported: () => void;
  /**
   * Whether the frames are arriving; false after repeated failures, when reads
   * take over. `outOfReach` says that the computer has gone silent.
   */
  readonly onFollowing: (following: boolean, outOfReach: boolean) => void;
}): Promise<void> {
  const { transport, threadId, operationId, signal } = input;
  let place = input.from ?? CODE_FOLLOW_START;
  const moveTo = (next: CodeFollowPlace) => {
    place = next;
    input.onPlace?.(next);
  };
  let following: boolean | undefined;
  const setFollowing = (next: boolean, outOfReach = false) => {
    if (signal.aborted || following === next) return;
    following = next;
    input.onFollowing(next, outOfReach);
  };
  // After empty or failing streams, opening headers alone cannot retire
  // the fallback. Wait for a frame or a sustained connection.
  let doubted = false;
  let pace = INITIAL_LIVE_REFRESH_PACE;
  let unshown: string | undefined;
  const reply = paceReply(() => {
    const text = unshown;
    unshown = undefined;
    if (text !== undefined && !signal.aborted) input.onText(text);
  });
  const showWaiting = () => {
    if (unshown !== undefined) reply.now();
  };
  signal.addEventListener("abort", reply.stop, { once: true });
  // What an earlier follow built may not be on the screen: its last words were
  // still to be drawn, or the page was read again since with a cut reply.
  if (place.text !== undefined && place.text !== "" && !signal.aborted) input.onText(place.text);
  try {
    while (!signal.aborted) {
      if (!(await waitForForeground(signal))) return;
      const startedAt = place.cursor;
      let brought = 0;
      let ended = false;
      const read = openHeldRead(signal);
      const take = (frames: ReadonlyArray<CodeOperationStreamFrame>) => {
        if (signal.aborted || ended) return;
        doubted = false;
        setFollowing(true);
        const held = place.text;
        const folded = foldOperationFrames(held, frames);
        brought += frames.length;
        moveTo({ cursor: frames.at(-1)?.cursor ?? place.cursor, text: folded.text });
        if (folded.text !== undefined && folded.text !== held) {
          unshown = folded.text;
          reply.soon();
        }
        if (!folded.needsRead && !folded.ended) return;
        // The words stand on the screen before what is read beside them.
        showWaiting();
        input.onNeedsRead();
        if (!folded.ended) return;
        // The window read takes over: left true, a failed or lagging read of
        // the ended turn would leave it showing as running with no reads.
        ended = true;
        setFollowing(false);
        input.onEnded();
        read.end();
      };
      let delayMs: number | undefined;
      try {
        const followed = await followMobileCodeOperation({
          transport,
          threadId,
          operationId,
          afterCursor: place.cursor,
          signal: read.signal,
          onFrames: take,
          onHeard: () => {
            read.heard();
            if (!ended && (!doubted || read.wasHeld())) setFollowing(true);
          },
        });
        if (signal.aborted || ended) return;
        if (read.gaveUp() === "background") continue;
        if (read.gaveUp() === "silent") throw new Error(t("The computer went silent."));
        if (followed.status === "unsupported") {
          setFollowing(false);
          input.onUnsupported();
          return;
        }
        if (followed.status === "snapshot-required") {
          // The replay restarts from its beginning on a fresh read of the
          // turn. One that cannot even begin is asked for ever less often.
          moveTo(CODE_FOLLOW_START);
          doubted = true;
          setFollowing(false);
          input.onNeedsRead();
          pace = nextLiveRefreshPace(pace, startedAt > 0 || brought > 0 ? "changed" : "unchanged");
          delayMs = pace.delayMs;
        } else if (brought > 0) {
          pace = nextLiveRefreshPace(pace, "changed");
          delayMs = brought < FRAMES_PER_READ ? NEXT_FRAMES_DELAY_MS : undefined;
        } else if (read.wasHeld()) {
          // The computer held the read while nothing happened, which was the wait.
          doubted = false;
          setFollowing(true);
          pace = INITIAL_LIVE_REFRESH_PACE;
        } else {
          // It answers at once only when no turn runs there any more, or when
          // it is too old to wait. Either way the window reads say how the
          // turn stands.
          doubted = true;
          setFollowing(false);
          pace = nextLiveRefreshPace(pace, "unchanged");
          delayMs = pace.delayMs;
        }
      } catch {
        if (signal.aborted || ended) return;
        if (read.gaveUp() === "background") continue;
        const silent = read.gaveUp() === "silent";
        if (brought > 0 || read.wasAlive()) {
          // It worked until it broke, as when the phone changes network: the
          // words are asked for again at once, and only then ever less often.
          // A silence was a wait already, and counts as the first failure.
          pace = silent
            ? nextLiveRefreshPace(INITIAL_LIVE_REFRESH_PACE, "failed")
            : INITIAL_LIVE_REFRESH_PACE;
          continue;
        }
        pace = nextLiveRefreshPace(pace, "failed");
        delayMs = pace.delayMs;
        // The window read takes over while the stream is failing, so the screen
        // keeps its own reconnecting notice.
        if (pace.failures >= RECONNECTING_AFTER_FAILURES) {
          doubted = true;
          setFollowing(false, silent);
        }
      } finally {
        read.close();
        // What waited for its turn is shown however the read ended.
        showWaiting();
      }
      if (delayMs !== undefined && !(await waitForDelayOrWake(signal, delayMs))) return;
    }
  } finally {
    reply.stop();
    signal.removeEventListener("abort", reply.stop);
  }
}
