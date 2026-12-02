import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { ChatThreadView } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

type AppStateStatus = "active" | "background" | "inactive";

const { appState, appStateListeners, loadMobileChatThread, subscribeMobileChatEvents } = vi.hoisted(
  () => {
    const listeners = new Set<(next: AppStateStatus) => void>();
    const state: {
      currentState: AppStateStatus;
      addEventListener: (
        event: "change",
        listener: (next: AppStateStatus) => void,
      ) => { remove: () => void };
    } = {
      currentState: "active",
      addEventListener: (_event, listener) => {
        listeners.add(listener);
        return {
          remove: () => {
            listeners.delete(listener);
          },
        };
      },
    };
    return {
      appState: state,
      appStateListeners: listeners,
      loadMobileChatThread: vi.fn(),
      subscribeMobileChatEvents: vi.fn(),
    };
  },
);

function setAppState(next: AppStateStatus): void {
  appState.currentState = next;
  for (const listener of [...appStateListeners]) listener(next);
}

vi.mock("react-native", () => ({ AppState: appState }));
vi.mock("@octant/client-runtime", () => ({
  loadMobileChatThread: (...args: ReadonlyArray<unknown>) => loadMobileChatThread(...args),
  subscribeMobileChatEvents: (...args: ReadonlyArray<unknown>) =>
    subscribeMobileChatEvents(...args),
}));

import { runChatEventLoop } from "./chatEventLoop";

const fakeTransport = {} as MobileRemoteTransport;

function fakeView(lastSequence: number): ChatThreadView {
  return { lastSequence } as ChatThreadView;
}

describe("chat event loop", () => {
  afterEach(() => {
    appState.currentState = "active";
    appStateListeners.clear();
    loadMobileChatThread.mockReset();
    subscribeMobileChatEvents.mockReset();
  });

  it("reloads unapplied chat events on foreground when backgrounding interrupted a stream after frames arrived", async () => {
    const subscribedCursors: number[] = [];
    const seenViews: number[] = [];
    let attempt = 0;

    subscribeMobileChatEvents.mockImplementation(async function* (input: {
      readonly afterSequence: number;
      readonly signal: AbortSignal;
    }) {
      subscribedCursors.push(input.afterSequence);
      attempt += 1;
      if (attempt === 1) {
        yield { sequence: 5 };
        await new Promise<void>((resolve) => {
          if (input.signal.aborted) {
            resolve();
            return;
          }
          input.signal.addEventListener("abort", () => resolve(), { once: true });
        });
        return;
      }
      // Second subscription after foregrounding receives no new frames until aborted.
      await new Promise<void>((resolve) => {
        if (input.signal.aborted) {
          resolve();
          return;
        }
        input.signal.addEventListener("abort", () => resolve(), { once: true });
      });
    });

    loadMobileChatThread.mockResolvedValue(fakeView(5));

    const controller = new AbortController();
    const reconnectingCalls: boolean[] = [];
    const loop = runChatEventLoop({
      transport: fakeTransport,
      threadId: "chat-1",
      startSequence: 2,
      signal: controller.signal,
      onView: (view) => seenViews.push(view.lastSequence),
      onReconnecting: (state) => reconnectingCalls.push(state),
    });

    await vi.waitFor(() => expect(subscribedCursors).toEqual([2]));
    // Yield microtasks so frame 5 is consumed before backgrounding.
    await Promise.resolve();
    await Promise.resolve();

    setAppState("background");
    await Promise.resolve();
    await Promise.resolve();
    expect(loadMobileChatThread).not.toHaveBeenCalled();

    setAppState("active");
    await vi.waitFor(() => expect(seenViews).toEqual([5]));
    await vi.waitFor(() => expect(subscribedCursors).toEqual([2, 5]));
    expect(reconnectingCalls).not.toContain(true);

    controller.abort();
    await loop;
  });
});
