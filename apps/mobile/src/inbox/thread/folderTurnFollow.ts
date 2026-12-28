import { followMobileFolderTurns, type MobileRemoteTransport } from "@octant/client-runtime";
import type { FolderTurnStreamFrame } from "@octant/contracts";
import {
  INITIAL_LIVE_REFRESH_PACE,
  RECONNECTING_AFTER_FAILURES,
  nextLiveRefreshPace,
} from "../threadRefreshPolicy";
import { waitForDelayOrWake, waitForForeground } from "./foregroundWaits";
import { openHeldRead } from "./heldRead";
import { paceReply } from "./replyPace";
import { orSilent } from "./silence";
import type { WorkFeedPlace } from "./folderTurnRun";

/**
 * The least a computer keeps a quiet Work stream open (it ends one after about
 * five minutes). One that closed sooner without a word was not the wait: the
 * computer had no place for it.
 */
const QUIET_WORK_STREAM_MS = 240_000;

/**
 * The longest wait between streams while no turn is under way. An idle thread
 * may lie open for hours, so a computer that gives it no stream is asked ever
 * less often; a turn that starts here ends the wait.
 */
export const MAX_IDLE_WORK_WAIT_MS = 300_000;

/**
 * The first such wait after a stream that brought nothing at all, not even the
 * line a computer opens it with. An older computer sends none, and says nothing
 * until a turn runs.
 */
export const UNHEARD_IDLE_WORK_WAIT_MS = 60_000;

/** How one stream ended, or the read before it. */
type StreamEnd =
  | "background"
  /** It brought frames, or was held as long as the computer holds a quiet one. */
  | "brought"
  /** Its frames do not follow the turns held. */
  | "refused"
  /** The computer closed it with nothing. */
  | "empty"
  /** The connection said nothing more, after the computer was in reach through it. */
  | "lost"
  /** Nothing at all came before it was given up. */
  | "unheard"
  | "broke"
  | "read-failed"
  | "read-silent";

/**
 * Follows a folder thread while its screen is in front, over one stream the
 * computer keeps open and sends each change on as it happens. The caller holds the turns and
 * their place in the feed, since its reads change both; this loop says when to
 * put frames on them. A reply's first words are put on at once and what
 * follows is gathered, so the reply is drawn a few times a second and a
 * backlog once; any other change is put on with the words that came before it.
 *
 * However a stream ends, its place is not trusted afterwards: the computer may
 * have started again and count anew. The turns are read again and the stream
 * opens from where that read stands. It ends on a computer without the feed,
 * and when aborted; while the app is in the background it waits.
 */
export async function runFolderTurnFollow(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly signal: AbortSignal;
  /** Where the turns held now stand in the feed. */
  readonly place: () => WorkFeedPlace;
  /** Put frames on the held turns; false when the turns must be read again instead. */
  readonly grow: (frames: ReadonlyArray<FolderTurnStreamFrame>) => boolean;
  /** The stream ended, so the place it reached says nothing any more. */
  readonly onLost: () => void;
  /** Read the newest turns again; false when the computer did not answer. */
  readonly reread: () => Promise<boolean>;
  /** Whether a turn is under way, so its words are waited for. */
  readonly underWay: () => boolean;
  /**
   * Given a way to end a wait while no turn is under way, for when one starts;
   * what it answers with is called once the wait is over.
   */
  readonly onRest?: (wake: () => void) => () => void;
  /**
   * Whether the frames are arriving, and so stand in for the re-reads of a live
   * turn. `outOfReach` says that the computer has gone silent.
   */
  readonly onFollowing: (following: boolean, outOfReach: boolean) => void;
}): Promise<void> {
  const { transport, threadId, signal } = input;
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
  let idleWaitMs = 0;
  let arrived: FolderTurnStreamFrame[] = [];
  // Whose words are streaming, since the first of each reply is drawn at once.
  let streamedRequest: string | undefined;
  let onGrown: (grew: boolean) => void = () => undefined;
  const drawing = paceReply(() => {
    const frames = arrived;
    arrived = [];
    if (frames.length > 0 && !signal.aborted) onGrown(input.grow(frames));
  });
  signal.addEventListener("abort", drawing.stop, { once: true });

  /** One stream, from a place in the feed until it ends, and what came of it. */
  const followFrom = async (afterSequence: number): Promise<StreamEnd | "unsupported"> => {
    const read = openHeldRead(signal);
    let heard = false;
    let brought = false;
    let refused = false;
    onGrown = (grew) => {
      if (grew) {
        brought = true;
        doubted = false;
        pace = INITIAL_LIVE_REFRESH_PACE;
        setFollowing(true);
        return;
      }
      refused = true;
      read.end();
    };
    let ended: "unsupported" | "failed" | "closed";
    try {
      const followed = await followMobileFolderTurns({
        transport,
        threadId,
        afterSequence,
        signal: read.signal,
        onHeard: () => {
          heard = true;
          read.heard();
          if (!doubted || read.wasHeld()) setFollowing(true);
        },
        onFrames: (frames) => {
          if (signal.aborted || refused) return;
          arrived.push(...frames);
          let more = true;
          for (const frame of frames) {
            const words = frame.kind === "response-delta" ? String(frame.requestId) : undefined;
            if (words === undefined || words !== streamedRequest) more = false;
            streamedRequest = words ?? streamedRequest;
          }
          if (more) drawing.soon();
          else drawing.now();
        },
      });
      ended = followed.status;
    } catch {
      ended = "failed";
    } finally {
      read.close();
    }
    // What waited for its turn is drawn however the stream ended.
    if (arrived.length > 0) drawing.now();
    if (ended === "unsupported") return ended;
    if (read.gaveUp() === "background") return "background";
    const alive = brought || read.wasAlive();
    if (read.gaveUp() === "silent") return alive ? "lost" : heard ? "broke" : "unheard";
    if (brought) return "brought";
    if (refused) return "refused";
    if (ended === "failed") {
      // It worked until it broke, so what failed before it says nothing now.
      if (alive) {
        pace = INITIAL_LIVE_REFRESH_PACE;
        idleWaitMs = 0;
      }
      return "broke";
    }
    return read.openForMs() >= QUIET_WORK_STREAM_MS ? "brought" : "empty";
  };

  /** Reads the turns again when their place is not known, then follows them from it. */
  const followOnce = async (): Promise<StreamEnd | "unsupported"> => {
    if (input.place() === "unknown") {
      const read = await orSilent(input.reread(), "silent" as const);
      if (signal.aborted) return "background";
      if (read === "silent") return "read-silent";
      if (!read) return "read-failed";
    }
    const place = input.place();
    if (place === "none") return "unsupported";
    // The read was dropped for something newer, and is made again.
    if (place === "unknown") return "read-failed";
    const ended = await followFrom(place);
    if (!signal.aborted && ended !== "unsupported") input.onLost();
    return ended;
  };

  let refusedBefore = false;
  try {
    while (!signal.aborted) {
      if (!(await waitForForeground(signal))) return;
      const ended = await followOnce();
      if (signal.aborted) return;
      if (ended === "unsupported") return setFollowing(false);
      // The read that comes before the next stream is wait enough after one
      // that brought something, and after the first refusal of a place.
      const again =
        ended === "background" || ended === "brought" || (ended === "refused" && !refusedBefore);
      refusedBefore = ended === "refused";
      if (again) {
        idleWaitMs = 0;
        continue;
      }
      if (ended === "lost") {
        // The silence was wait enough, and counts as the first failure.
        pace = nextLiveRefreshPace(INITIAL_LIVE_REFRESH_PACE, "failed");
        idleWaitMs = 0;
        continue;
      }
      const answered = ended === "refused" || ended === "empty";
      pace = nextLiveRefreshPace(pace, answered ? "unchanged" : "failed");
      if (answered || pace.failures >= RECONNECTING_AFTER_FAILURES) doubted = true;
      const idle = !input.underWay();
      idleWaitMs = idle
        ? Math.min(
            MAX_IDLE_WORK_WAIT_MS,
            Math.max(
              idleWaitMs * 2,
              ended === "unheard" ? UNHEARD_IDLE_WORK_WAIT_MS : pace.delayMs,
            ),
          )
        : 0;
      // The window reads take over, which keep the screen's own reconnecting notice.
      if (idle || doubted) {
        setFollowing(false, ended === "read-silent" && pace.reconnecting);
      }
      const delayMs = idle ? idleWaitMs : pace.delayMs;
      if (!(await waitForDelayOrWake(signal, delayMs, idle ? input.onRest : undefined))) return;
    }
  } finally {
    drawing.stop();
    signal.removeEventListener("abort", drawing.stop);
  }
}
