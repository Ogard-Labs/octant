import { AppState } from "react-native";
import { applyChatAttemptFrame, subscribeMobileChatEvents } from "@octant/client-runtime";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { ChatThreadView } from "@octant/contracts";
import {
  MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS,
  RECONNECTING_AFTER_FAILURES,
  nextMobileChatIdleRefreshDelay,
} from "../threadRefreshPolicy";

export async function waitForForeground(signal: AbortSignal): Promise<boolean> {
  if (AppState.currentState === "active") return true;
  return new Promise((resolve) => {
    let settled = false;
    let subscription: { remove: () => void } | undefined;
    const abort = () => finish(false);
    const finish = (active: boolean) => {
      if (settled) return;
      settled = true;
      subscription?.remove();
      signal.removeEventListener("abort", abort);
      resolve(active);
    };
    subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") finish(true);
    });
    signal.addEventListener("abort", abort, { once: true });
    if (AppState.currentState === "active") finish(true);
  });
}

async function waitForDelayOrWake(signal: AbortSignal, delayMs: number): Promise<boolean> {
  if (signal.aborted) return false;
  return new Promise((resolve) => {
    let settled = false;
    let previous = AppState.currentState;
    let subscription: { remove: () => void } | undefined;
    const finish = (completed: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      subscription?.remove();
      signal.removeEventListener("abort", abort);
      resolve(completed);
    };
    const abort = () => finish(false);
    const timer = setTimeout(() => finish(true), delayMs);
    if (typeof AppState?.addEventListener === "function") {
      subscription = AppState.addEventListener("change", (next) => {
        const woke = previous !== "active" && next === "active";
        previous = next;
        if (woke) finish(true);
      });
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

/**
 * Follows a chat thread's events and grows the held view from each streamed
 * frame, so a reply shows as it is written and no frame costs a thread read.
 * A frame the view cannot absorb (a settled attempt, an attempt or turn the
 * view does not hold, a missing body), a gap and a return to the foreground
 * after a failure read the newest window again through `reread`. It keeps
 * reconnecting on error, pauses cleanly while backgrounded, and reports
 * `reconnecting` once two attempts in a row failed so the screen does not look
 * frozen while the host is away.
 */
export async function runChatEventLoop(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly view: ChatThreadView;
  /** Reads the newest window again; the caller joins it onto the earlier pages it holds. */
  readonly reread: (held: ChatThreadView) => Promise<ChatThreadView>;
  readonly signal: AbortSignal;
  readonly onView: (view: ChatThreadView) => void;
  readonly onReconnecting: (reconnecting: boolean) => void;
}): Promise<void> {
  const { transport, threadId, signal } = input;
  let view = input.view;
  let cursor = view.lastSequence;
  let needsReload = false;
  let idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
  let consecutiveFailures = 0;

  const reload = async (): Promise<boolean> => {
    const next = await input.reread(view);
    if (signal.aborted) return false;
    view = next;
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
        receivedFrame = true;
        const grown = applyChatAttemptFrame(view, frame);
        if (grown === undefined) {
          // Later frames build on this one, so stop and read the window.
          needsReload = true;
          break;
        }
        if (grown !== view) {
          view = grown;
          input.onView(grown);
        }
        cursor = Math.max(cursor, frame.sequence);
      }
      if (signal.aborted) return;
      if (backgrounded || AppState.currentState !== "active") {
        // Paused by backgrounding: frames already applied stay, and the cursor
        // resumes from the last of them on return.
        idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
        continue;
      }
      if (needsReload) {
        if (!(await reload())) return;
      }
      consecutiveFailures = 0;
      input.onReconnecting(false);
      const delayMs = receivedFrame ? MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS : idleDelayMs;
      if (!(await waitForDelayOrWake(signal, delayMs))) return;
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
      appStateSub?.remove();
      signal.removeEventListener("abort", forwardAbort);
    }
    idleDelayMs = nextMobileChatIdleRefreshDelay({ currentDelayMs: idleDelayMs, receivedFrame });
  }
}
