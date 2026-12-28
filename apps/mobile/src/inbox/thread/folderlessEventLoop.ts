import { AppState } from "react-native";
import { waitForDelayOrWake, waitForForeground } from "./foregroundWaits";
import { openHeldRead } from "./heldRead";
import { paceReply } from "./replyPace";
import { orSilent, SILENT_WINDOW_READ_MS } from "./silence";
import {
  applyFolderlessAttemptFrame,
  latestActiveFolderlessAttempt,
  subscribeMobileFolderlessThreadEvents,
} from "@octant/client-runtime";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { FolderlessThreadEventFrame, FolderlessThreadView } from "@octant/contracts";
import {
  MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS,
  RECONNECTING_AFTER_FAILURES,
  nextMobileFolderlessIdleRefreshDelay,
} from "../threadRefreshPolicy";

/**
 * Whether the thread waits for words now. An attempt parked at a usage limit
 * does not: it waits for a reset that may be hours away.
 */
function awaitsReply(view: FolderlessThreadView): boolean {
  const attempt = latestActiveFolderlessAttempt(view);
  return attempt !== undefined && attempt.usageLimit === undefined;
}

/**
 * Follows a text thread's events and grows the held view from the streamed
 * frames, so a reply shows as it is written and no frame costs a thread read.
 * A reply's first words show at once and what follows is gathered, so it is
 * drawn a few times a second and a backlog once; any other change is drawn
 * with the words that came before it. A frame the view cannot absorb (a settled
 * attempt, an attempt or turn the view does not hold, a missing body), a gap
 * and a return to the foreground after a failure read the newest window again
 * through `reread`.
 *
 * The host ends a stream after so many frames, so one that brought some is
 * opened again at once: a wait there held back words already written. It also
 * ends one after a quiet spell. While an attempt runs, the next is opened at
 * once, since the quiet stream was itself the wait. A thread with nothing
 * running is asked ever less often, until something runs. One that says
 * nothing for longer than the host holds it was lost without a word, and is
 * opened again. The loop keeps reconnecting on error, pauses cleanly while
 * backgrounded, and reports `reconnecting` once two attempts in a row failed so
 * the screen does not look frozen while the host is away.
 */
export async function runFolderlessEventLoop(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /**
   * The view the screen holds now. Frames and reads apply to it, not to a copy
   * the loop kept, so a page the person loaded earlier or a mutation's result
   * is not overwritten by the next frame.
   */
  readonly view: () => FolderlessThreadView;
  /**
   * Reads the newest window again; the caller joins it onto the earlier pages
   * it holds when the window arrives, since a page may load while it is read.
   */
  readonly reread: () => Promise<FolderlessThreadView>;
  readonly signal: AbortSignal;
  readonly onView: (view: FolderlessThreadView) => void;
  readonly onReconnecting: (reconnecting: boolean) => void;
  /**
   * Given a way to end a wait between streams, for when an attempt starts
   * meanwhile; what it answers with is called once the wait is over.
   */
  readonly onRest?: (wake: () => void) => () => void;
}): Promise<void> {
  const { transport, threadId, signal } = input;
  let cursor: number = input.view().lastSequence;
  let needsReload = false;
  let idleDelayMs = MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS;
  let consecutiveFailures = 0;
  let arrived: FolderlessThreadEventFrame[] = [];
  // Whose words are streaming, since the first of each reply is drawn at once.
  let streamedAttempt: string | undefined;
  let endStream: () => void = () => undefined;

  const drawing = paceReply(() => {
    const frames = arrived;
    arrived = [];
    if (signal.aborted || needsReload) return;
    const held = input.view();
    let view = held;
    for (const frame of frames) {
      const grown = applyFolderlessAttemptFrame(view, frame);
      if (grown === undefined) {
        // Later frames build on this one, so stop and read the window.
        needsReload = true;
        break;
      }
      view = grown;
      cursor = Math.max(cursor, frame.sequence);
    }
    if (view !== held) input.onView(view);
    if (needsReload) endStream();
  });
  signal.addEventListener("abort", drawing.stop, { once: true });

  const reload = async (): Promise<"read" | "failed" | "stopped"> => {
    needsReload = true;
    const next = await orSilent(input.reread(), undefined, SILENT_WINDOW_READ_MS).catch(
      () => undefined,
    );
    if (signal.aborted) return "stopped";
    if (next === undefined) return "failed";
    cursor = next.lastSequence;
    input.onView(next);
    needsReload = false;
    return "read";
  };
  const noteFailure = () => {
    consecutiveFailures += 1;
    if (consecutiveFailures >= RECONNECTING_AFTER_FAILURES) input.onReconnecting(true);
  };
  const noteAnswer = () => {
    consecutiveFailures = 0;
    input.onReconnecting(false);
  };
  /** Waits before the next try; the wait grows until something arrives. */
  const rest = async (receivedFrame: boolean): Promise<boolean> => {
    let woken = false;
    const delayMs = receivedFrame ? MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS : idleDelayMs;
    const completed = await waitForDelayOrWake(signal, delayMs, (wake) => {
      const forget = input.onRest?.(() => {
        woken = true;
        wake();
      });
      return () => forget?.();
    });
    idleDelayMs = nextMobileFolderlessIdleRefreshDelay({
      currentDelayMs: idleDelayMs,
      receivedFrame: receivedFrame || woken,
    });
    return completed;
  };

  try {
    while (!signal.aborted) {
      if (!(await waitForForeground(signal))) return;
      if (needsReload) {
        const read = await reload();
        if (read === "stopped") return;
        if (read === "failed") {
          if (AppState.currentState !== "active") {
            idleDelayMs = MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS;
            continue;
          }
          noteFailure();
          if (!(await rest(false))) return;
          continue;
        }
        noteAnswer();
      }

      const openedAt = cursor;
      let receivedFrame = false;
      let broke = false;
      const stream = openHeldRead(signal);
      endStream = stream.end;
      try {
        for await (const frames of subscribeMobileFolderlessThreadEvents({
          transport,
          threadId,
          afterSequence: cursor,
          signal: stream.signal,
        })) {
          if (signal.aborted) return;
          stream.heard();
          // Said now and not when the stream ends, which may be a whole reply later.
          if (consecutiveFailures > 0) noteAnswer();
          receivedFrame = true;
          arrived.push(...frames);
          let more = true;
          for (const { event } of frames) {
            const words =
              event.kind === "attempt-response-appended" ? String(event.attemptId) : undefined;
            if (words === undefined || words !== streamedAttempt) more = false;
            streamedAttempt = words ?? streamedAttempt;
          }
          if (more) drawing.soon();
          else drawing.now();
          if (needsReload) break;
        }
      } catch {
        broke = true;
      } finally {
        stream.close();
      }
      // What waited for its turn is drawn however the stream ended.
      if (arrived.length > 0) drawing.now();
      if (signal.aborted) return;
      if (stream.gaveUp() === "background" || AppState.currentState !== "active") {
        // Paused by backgrounding, or the system stopped the stream there:
        // frames already applied stay, and the cursor resumes from the last of
        // them on return.
        idleDelayMs = MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS;
        continue;
      }
      const grew = cursor > openedAt;

      if (!needsReload && (broke || stream.gaveUp() === "silent")) {
        // It worked until it broke, as when the phone changes network, so
        // another is opened at once; one that brought nothing waits. A silence
        // is a failure whatever came before it.
        const silent = stream.gaveUp() === "silent";
        if (!grew || silent) noteFailure();
        // A broken stream may have dropped frames, so the window is read again.
        const read = await reload();
        if (read === "stopped") return;
        if (read === "failed" && (grew || silent)) noteFailure();
        if (grew && read === "read") idleDelayMs = MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS;
        else if (!(await rest(false))) return;
        continue;
      }

      const absorbed = !needsReload;
      if (needsReload) {
        const read = await reload();
        if (read === "stopped") return;
        if (read === "failed") {
          noteFailure();
          if (!(await rest(false))) return;
          continue;
        }
      }
      noteAnswer();
      const moved = cursor > openedAt;
      if ((moved && absorbed) || ((moved || stream.wasHeld()) && awaitsReply(input.view()))) {
        idleDelayMs = MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS;
        continue;
      }
      if (!(await rest(receivedFrame))) return;
    }
  } finally {
    drawing.stop();
    signal.removeEventListener("abort", drawing.stop);
  }
}
