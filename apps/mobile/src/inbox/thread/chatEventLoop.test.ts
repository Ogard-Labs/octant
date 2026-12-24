import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { ChatThreadView } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

type AppStateStatus = "active" | "background" | "inactive";

const { appState, appStateListeners, applyChatAttemptFrame, subscribeMobileChatEvents } =
  vi.hoisted(() => {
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
  });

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
import { SILENT_THREAD_READ_MS } from "./silence";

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

    const screen = { view: fakeView(2) };
    const controller = new AbortController();
    const loop = runChatEventLoop({
      transport: fakeTransport,
      threadId: "chat-1",
      view: () => screen.view,
      reread,
      signal: controller.signal,
      onView: (view) => {
        screen.view = view;
        seenViews.push(view.lastSequence);
      },
      onReconnecting: () => undefined,
    });

    await vi.waitFor(() => expect(seenViews).toEqual([3, 4]));
    expect(reread).not.toHaveBeenCalled();

    controller.abort();
    await loop;
  });

  it("opens the stream again at once after one that brought words, and waits after an empty one", async () => {
    vi.useFakeTimers();
    try {
      const subscribedCursors: number[] = [];
      subscribeMobileChatEvents.mockImplementation(async function* (input: {
        readonly afterSequence: number;
      }) {
        subscribedCursors.push(input.afterSequence);
        // The host ends a stream after so many frames, then after a quiet spell.
        if (subscribedCursors.length <= 2) yield { sequence: input.afterSequence + 1 };
      });
      applyChatAttemptFrame.mockImplementation(
        (_view: ChatThreadView, frame: { sequence: number }) => fakeView(frame.sequence),
      );
      const screen = { view: fakeView(2) };
      const controller = new AbortController();
      const loop = runChatEventLoop({
        transport: fakeTransport,
        threadId: "chat-1",
        view: () => screen.view,
        reread: vi.fn(),
        signal: controller.signal,
        onView: (view) => {
          screen.view = view;
        },
        onReconnecting: () => undefined,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(subscribedCursors).toEqual([2, 3, 4]);
      await vi.advanceTimersByTimeAsync(700);
      expect(subscribedCursors).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(100);
      expect(subscribedCursors).toHaveLength(4);
      controller.abort();
      await loop;
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens a stream again when the computer goes silent without closing it", async () => {
    vi.useFakeTimers();
    try {
      const subscribedCursors: number[] = [];
      subscribeMobileChatEvents.mockImplementation(async function* (input: {
        readonly afterSequence: number;
        readonly signal: AbortSignal;
      }) {
        subscribedCursors.push(input.afterSequence);
        if (subscribedCursors.length > 1) return neverEnding(input);
        yield { sequence: 3 };
        // Words within the limit keep it open.
        await new Promise((resolve) => setTimeout(resolve, SILENT_THREAD_READ_MS - 1_000));
        yield { sequence: 4 };
        await neverEnding(input);
        throw new Error("aborted");
      });
      applyChatAttemptFrame.mockImplementation(
        (_view: ChatThreadView, frame: { sequence: number }) => fakeView(frame.sequence),
      );
      const screen = { view: fakeView(2) };
      const controller = new AbortController();
      const loop = runChatEventLoop({
        transport: fakeTransport,
        threadId: "chat-1",
        view: () => screen.view,
        reread: async () => fakeView(9),
        signal: controller.signal,
        onView: (view) => {
          screen.view = view;
        },
        onReconnecting: () => undefined,
      });
      await vi.advanceTimersByTimeAsync(2 * SILENT_THREAD_READ_MS - 2_000);
      expect(subscribedCursors).toEqual([2]);
      expect(screen.view.lastSequence).toBe(4);
      await vi.advanceTimersByTimeAsync(3_000);
      // What was written meanwhile is read, and the stream goes on from there.
      expect(subscribedCursors).toEqual([2, 9]);
      controller.abort();
      await loop;
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies a frame to the view the screen holds now, keeping a page loaded meanwhile", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    subscribeMobileChatEvents.mockImplementation(async function* (input: {
      readonly signal: AbortSignal;
    }) {
      await gate;
      yield { sequence: 3 };
      await neverEnding(input);
    });
    const appliedTo: ChatThreadView[] = [];
    applyChatAttemptFrame.mockImplementation(
      (held: ChatThreadView, frame: { sequence: number }) => {
        appliedTo.push(held);
        return { ...held, lastSequence: frame.sequence } as ChatThreadView;
      },
    );
    const screen = { view: fakeView(2) };
    const withEarlierPage = { ...screen.view, earlierPage: true } as unknown as ChatThreadView;

    const controller = new AbortController();
    const loop = runChatEventLoop({
      transport: fakeTransport,
      threadId: "chat-1",
      view: () => screen.view,
      reread: vi.fn(),
      signal: controller.signal,
      onView: (view) => {
        screen.view = view;
      },
      onReconnecting: () => undefined,
    });
    // The person loads an earlier page while the stream is quiet.
    screen.view = withEarlierPage;
    release();

    await vi.waitFor(() => expect(screen.view.lastSequence).toBe(3));
    expect(appliedTo).toEqual([withEarlierPage]);
    expect(screen.view).toMatchObject({ earlierPage: true });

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

    const screen = { view: fakeView(2) };
    const controller = new AbortController();
    const loop = runChatEventLoop({
      transport: fakeTransport,
      threadId: "chat-1",
      view: () => screen.view,
      reread,
      signal: controller.signal,
      onView: (view) => {
        screen.view = view;
        seenViews.push(view.lastSequence);
      },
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
    const screen = { view: fakeView(2) };

    const controller = new AbortController();
    const reconnectingCalls: boolean[] = [];
    const loop = runChatEventLoop({
      transport: fakeTransport,
      threadId: "chat-1",
      view: () => screen.view,
      reread,
      signal: controller.signal,
      onView: (view) => {
        screen.view = view;
        seenViews.push(view.lastSequence);
      },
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
