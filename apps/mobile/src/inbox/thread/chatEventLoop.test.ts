import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { ChatThreadView } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

type AppStateStatus = "active" | "background" | "inactive";

const { appState, appStateListeners, applyChatAttemptFrame, subscribeMobileChatEvents } = vi.hoisted(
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
      applyChatAttemptFrame: vi.fn(),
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
  applyChatAttemptFrame: (...args: ReadonlyArray<unknown>) => applyChatAttemptFrame(...args),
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
    applyChatAttemptFrame.mockReset();
    subscribeMobileChatEvents.mockReset();
  });

  function neverEnding(input: { readonly signal: AbortSignal }): Promise<void> {
    return new Promise<void>((resolve) => {
      if (input.signal.aborted) resolve();
      input.signal.addEventListener("abort", () => resolve(), { once: true });
    });
  }

  it("grows the view from each streamed frame without reading the thread", async () => {
    const seenViews: number[] = [];
    subscribeMobileChatEvents.mockImplementation(async function* (input: {
      readonly signal: AbortSignal;
    }) {
      yield { sequence: 3 };
      yield { sequence: 4 };
      await neverEnding(input);
    });
    applyChatAttemptFrame.mockImplementation((_view: ChatThreadView, frame: { sequence: number }) =>
      fakeView(frame.sequence),
    );
    const reread = vi.fn();

    const controller = new AbortController();
    const loop = runChatEventLoop({
      transport: fakeTransport,
      threadId: "chat-1",
      view: fakeView(2),
      reread,
      signal: controller.signal,
      onView: (view) => seenViews.push(view.lastSequence),
      onReconnecting: () => undefined,
    });

    await vi.waitFor(() => expect(seenViews).toEqual([3, 4]));
    expect(reread).not.toHaveBeenCalled();

    controller.abort();
    await loop;
  });

  it("reads the window again when a frame cannot be applied and resumes from it", async () => {
    const subscribedCursors: number[] = [];
    const seenViews: number[] = [];
    subscribeMobileChatEvents.mockImplementation(async function* (input: {
      readonly afterSequence: number;
      readonly signal: AbortSignal;
    }) {
      subscribedCursors.push(input.afterSequence);
      if (subscribedCursors.length === 1) {
        yield { sequence: 5 };
        yield { sequence: 6 };
        return;
      }
      await neverEnding(input);
    });
    applyChatAttemptFrame.mockReturnValue(undefined);
    const reread = vi.fn().mockResolvedValue(fakeView(6));

    const controller = new AbortController();
    const loop = runChatEventLoop({
      transport: fakeTransport,
      threadId: "chat-1",
      view: fakeView(2),
      reread,
      signal: controller.signal,
      onView: (view) => seenViews.push(view.lastSequence),
      onReconnecting: () => undefined,
    });

    await vi.waitFor(() => expect(subscribedCursors).toEqual([2, 6]));
    expect(reread).toHaveBeenCalledTimes(1);
    expect(applyChatAttemptFrame).toHaveBeenCalledTimes(1);
    expect(seenViews).toEqual([6]);

    controller.abort();
    await loop;
  });

  it("resumes from the last applied frame after backgrounding without a read", async () => {
    const subscribedCursors: number[] = [];
    const seenViews: number[] = [];
    subscribeMobileChatEvents.mockImplementation(async function* (input: {
      readonly afterSequence: number;
      readonly signal: AbortSignal;
    }) {
      subscribedCursors.push(input.afterSequence);
      if (subscribedCursors.length === 1) yield { sequence: 5 };
      await neverEnding(input);
    });
    applyChatAttemptFrame.mockImplementation((_view: ChatThreadView, frame: { sequence: number }) =>
      fakeView(frame.sequence),
    );
    const reread = vi.fn();

    const controller = new AbortController();
    const reconnectingCalls: boolean[] = [];
    const loop = runChatEventLoop({
      transport: fakeTransport,
      threadId: "chat-1",
      view: fakeView(2),
      reread,
      signal: controller.signal,
      onView: (view) => seenViews.push(view.lastSequence),
      onReconnecting: (state) => reconnectingCalls.push(state),
    });

    await vi.waitFor(() => expect(seenViews).toEqual([5]));
    setAppState("background");
    await Promise.resolve();
    await Promise.resolve();
    setAppState("active");
    await vi.waitFor(() => expect(subscribedCursors).toEqual([2, 5]));
    expect(reread).not.toHaveBeenCalled();
    expect(reconnectingCalls).not.toContain(true);

    controller.abort();
    await loop;
  });
});
