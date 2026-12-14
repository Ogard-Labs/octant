import { AppState } from "react-native";
import { loadMobileChatThread, subscribeMobileChatEvents } from "@octant/client-runtime";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { ChatThreadView } from "@octant/contracts";
import {
  MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS,
  nextMobileChatIdleRefreshDelay,
} from "../threadRefreshPolicy";

/** Failures in a row before the screen says it is reconnecting. */
const RECONNECTING_AFTER_FAILURES = 2;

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
 * Follows a chat thread's events and reloads the view after each burst. It
 * keeps reconnecting on error, pauses cleanly while backgrounded, and reports
 * `reconnecting` once two attempts in a row failed so the screen does not look
 * frozen while the host is away.
 */
export async function runChatEventLoop(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly startSequence: number;
  readonly signal: AbortSignal;
  readonly onView: (view: ChatThreadView) => void;
  readonly onReconnecting: (reconnecting: boolean) => void;
}): Promise<void> {
  const { transport, threadId, signal } = input;
  let appliedCursor = input.startSequence;
  let cursor = input.startSequence;
  let needsReload = false;
  let idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
  let consecutiveFailures = 0;

  while (!signal.aborted) {
    if (!(await waitForForeground(signal))) return;
    if (needsReload) {
      try {
        const next = await loadMobileChatThread(transport, threadId);
        if (signal.aborted) return;
        input.onView(next);
        appliedCursor = next.lastSequence;
        cursor = next.lastSequence;
        needsReload = false;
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
        cursor = frame.sequence;
      }
      if (signal.aborted) return;
      if (backgrounded || AppState.currentState !== "active") {
        // Paused by backgrounding: preserve any unapplied frame for foreground reload
        // without marking a failure or advancing past an unloaded view.
        if (receivedFrame) needsReload = true;
        cursor = appliedCursor;
        idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
        continue;
      }
      if (receivedFrame) {
        const next = await loadMobileChatThread(transport, threadId);
        if (signal.aborted) return;
        input.onView(next);
        appliedCursor = next.lastSequence;
        cursor = next.lastSequence;
      }
      consecutiveFailures = 0;
      input.onReconnecting(false);
      const delayMs = receivedFrame ? MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS : idleDelayMs;
      if (!(await waitForDelayOrWake(signal, delayMs))) return;
    } catch {
      if (signal.aborted) return;
      if (backgrounded || AppState.currentState !== "active") {
        // OS suspended the stream in background: keep the last applied cursor so
        // foregrounding reloads any unapplied events and resumes cleanly.
        if (receivedFrame) needsReload = true;
        cursor = appliedCursor;
        idleDelayMs = MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS;
        continue;
      }
      if (receivedFrame) needsReload = true;
      cursor = appliedCursor;
      receivedFrame = false;
      consecutiveFailures += 1;
      if (consecutiveFailures >= RECONNECTING_AFTER_FAILURES) input.onReconnecting(true);
      try {
        const next = await loadMobileChatThread(transport, threadId);
        if (!signal.aborted) {
          input.onView(next);
          appliedCursor = next.lastSequence;
          cursor = next.lastSequence;
          needsReload = false;
        }
      } catch {
        // Keep reconnecting while the thread is open.
      }
      if (!(await waitForDelayOrWake(signal, idleDelayMs))) return;
    } finally {
      appStateSub?.remove();
      signal.removeEventListener("abort", forwardAbort);
    }
    idleDelayMs = nextMobileChatIdleRefreshDelay({ currentDelayMs: idleDelayMs, receivedFrame });
  }
}
