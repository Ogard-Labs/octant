import { AppState } from "react-native";
import { waitForDelayOrWake, waitForForeground } from "./foregroundWaits";
import { orSilent, SILENT_WINDOW_READ_MS, watchForSilence } from "./silence";
import { applyChatAttemptFrame, subscribeMobileChatEvents } from "@octant/client-runtime";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { ChatThreadView } from "@octant/contracts";
import {
  MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS,
  RECONNECTING_AFTER_FAILURES,
  nextMobileChatIdleRefreshDelay,
} from "../threadRefreshPolicy";

/**
 * Follows a chat thread's events and grows the held view from each streamed
 * frame, so a reply shows as it is written and no frame costs a thread read.
 * A frame the view cannot absorb (a settled attempt, an attempt or turn the
 * view does not hold, a missing body), a gap and a return to the foreground
 * after a failure read the newest window again through `reread`. The host ends
 * a stream after so many frames, so one that brought some is opened again at
 * once: a wait there held back words already written. One that says nothing for
 * longer than the host holds it was lost without a word, and is opened again. It keeps
 * reconnecting on error, pauses cleanly while backgrounded, and reports
 * `reconnecting` once two attempts in a row failed so the screen does not look
 * frozen while the host is away.
 */
export async function runChatEventLoop(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /**
   * The view the screen holds now. Frames and reads apply to it, not to a copy
   * the loop kept, so a page the person loaded earlier or a mutation's result
   * is not overwritten by the next frame.
   */
  readonly view: () => ChatThreadView;
  /**
   * Reads the newest window again; the caller joins it onto the earlier pages
   * it holds when the window arrives, since a page may load while it is read.
   */
  readonly reread: () => Promise<ChatThreadView>;
  readonly signal: AbortSignal;
  readonly onView: (view: ChatThreadView) => void;
  readonly onReconnecting: (reconnecting: boolean) => void;
}): Promise<void> {
  const { transport, threadId, signal } = input;
  let cursor: number = input.view().lastSequence;
  let needsReload = false;
  let idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
  let consecutiveFailures = 0;

  const reload = async (): Promise<boolean> => {
    const next = await orSilent(input.reread(), undefined, SILENT_WINDOW_READ_MS);
    if (signal.aborted) return false;
    if (next === undefined) throw new Error("The computer did not answer the read.");
    cursor = next.lastSequence;
    input.onView(next);
    needsReload = false;
    return true;
  };

  while (!signal.aborted) {
    if (!(await waitForForeground(signal))) return;
    if (needsReload) {
      try {
        if (!(await reload())) return;
        consecutiveFailures = 0;
        input.onReconnecting(false);
      } catch {
        if (signal.aborted) return;
        if (AppState.currentState !== "active") {
          idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
          continue;
        }
        consecutiveFailures += 1;
        if (consecutiveFailures >= RECONNECTING_AFTER_FAILURES) input.onReconnecting(true);
        if (!(await waitForDelayOrWake(signal, idleDelayMs))) return;
        idleDelayMs = nextMobileChatIdleRefreshDelay({
          currentDelayMs: idleDelayMs,
          receivedFrame: false,
        });
        continue;
      }
    }
    const openedAt = cursor;
    let receivedFrame = false;
    let backgrounded = false;
    const attemptAbort = new AbortController();
    const forwardAbort = () => attemptAbort.abort();
    signal.addEventListener("abort", forwardAbort, { once: true });
    const appStateSub =
      typeof AppState?.addEventListener === "function"
        ? AppState.addEventListener("change", (next) => {
            if (next !== "active") {
              backgrounded = true;
              attemptAbort.abort();
            }
          })
        : undefined;
    const silence = watchForSilence(() => attemptAbort.abort());
    try {
      if (backgrounded || AppState.currentState !== "active") {
        idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
        continue;
      }
      for await (const frame of subscribeMobileChatEvents({
        transport,
        threadId,
        afterSequence: cursor,
        signal: attemptAbort.signal,
      })) {
        if (signal.aborted) return;
        silence.heard();
        receivedFrame = true;
        const held = input.view();
        const grown = applyChatAttemptFrame(held, frame);
        if (grown === undefined) {
          // Later frames build on this one, so stop and read the window.
          needsReload = true;
          break;
        }
        if (grown !== held) input.onView(grown);
        cursor = Math.max(cursor, frame.sequence);
      }
      silence.stop();
      if (signal.aborted) return;
      if (backgrounded || AppState.currentState !== "active") {
        // Paused by backgrounding: frames already applied stay, and the cursor
        // resumes from the last of them on return.
        idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
        continue;
      }
      const grew = !needsReload && cursor > openedAt;
      if (needsReload) {
        if (!(await reload())) return;
      }
      consecutiveFailures = 0;
      input.onReconnecting(false);
      if (!grew) {
        const delayMs = receivedFrame ? MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS : idleDelayMs;
        if (!(await waitForDelayOrWake(signal, delayMs))) return;
      }
    } catch {
      if (signal.aborted) return;
      if (backgrounded || AppState.currentState !== "active") {
        // OS suspended the stream in background: frames already applied stay,
        // and foregrounding resumes from the last of them.
        idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
        continue;
      }
      receivedFrame = false;
      consecutiveFailures += 1;
      if (consecutiveFailures >= RECONNECTING_AFTER_FAILURES) input.onReconnecting(true);
      try {
        // A broken stream may have dropped frames, so the window is read again.
        await reload();
      } catch {
        // Keep reconnecting while the thread is open.
        needsReload = true;
      }
      if (!(await waitForDelayOrWake(signal, idleDelayMs))) return;
    } finally {
      silence.stop();
      appStateSub?.remove();
      signal.removeEventListener("abort", forwardAbort);
    }
    idleDelayMs = nextMobileChatIdleRefreshDelay({ currentDelayMs: idleDelayMs, receivedFrame });
  }
}
