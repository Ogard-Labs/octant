import type { MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the phone asks the computer with, as far as these tests need it. */
interface Follow {
  readonly afterCursor: number;
  readonly onFrames: (frames: ReadonlyArray<unknown>) => void;
  readonly onHeard: () => void;
  readonly signal: AbortSignal;
}
type Answer = (follow: Follow) => Promise<{ readonly status: string }>;

const host = vi.hoisted(() => ({
  asked: [] as Array<{ readonly at: number; readonly afterCursor: number }>,
  answers: [] as Array<unknown>,
}));
const app = vi.hoisted(() => ({
  state: "active",
  listeners: new Set<(next: string) => void>(),
}));

vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return app.state;
    },
    addEventListener: (_kind: string, listener: (next: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => app.listeners.delete(listener) };
    },
  },
}));
vi.mock("@octant/client-runtime", () => ({
  followMobileCodeOperation: async (follow: Follow) => {
    host.asked.push({ at: Date.now(), afterCursor: follow.afterCursor });
    const answer = host.answers.shift() as Answer | undefined;
    return answer === undefined ? { status: "unsupported" } : answer(follow);
  },
}));

import { runCodeOperationFollow, type CodeFollowPlace } from "./codeOperationFollow";
import { SILENT_THREAD_READ_MS } from "./silence";

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const words = (cursor: number, displayText?: string) => ({
  cursor,
  event: { kind: "provider-content", channel: "message" },
  ...(displayText === undefined ? {} : { displayText }),
});
const tool = (cursor: number) => ({ cursor, event: { kind: "tool-activity" } });
const started = (cursor: number) => ({
  cursor,
  event: { kind: "operation-result", result: { kind: "provider-turn-state", state: "running" } },
});
const ended = (cursor: number) => ({
  cursor,
  event: { kind: "operation-state", state: "completed" },
});

/** The computer hands over a batch at once and closes, as one without the live answer does. */
const batch =
  (...frames: ReadonlyArray<unknown>): Answer =>
  async ({ onFrames, onHeard }) => {
    onHeard();
    if (frames.length > 0) onFrames(frames);
    return { status: "closed" };
  };
/** The computer holds the read for a while and closes it with nothing. */
const held =
  (ms: number): Answer =>
  async ({ onHeard }) => {
    await later(ms);
    onHeard();
    return { status: "closed" };
  };
const failed: Answer = async () => {
  throw new Error("offline");
};
/** The connection stays open and says nothing more; a follow given up ends quietly. */
const silent: Answer = async ({ signal }) => {
  await new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
  return { status: "closed" };
};

function follow(from?: CodeFollowPlace) {
  const controller = new AbortController();
  const seen = {
    texts: [] as string[],
    following: [] as boolean[],
    outOfReach: false,
    places: [] as CodeFollowPlace[],
    reads: 0,
    ends: 0,
    unsupported: 0,
  };
  const done = runCodeOperationFollow({
    transport: {} as MobileRemoteTransport,
    threadId: "thread-1",
    operationId: "operation-1",
    signal: controller.signal,
    ...(from === undefined ? {} : { from }),
    onPlace: (place) => seen.places.push(place),
    onText: (text) => seen.texts.push(text),
    onNeedsRead: () => (seen.reads += 1),
    onEnded: () => (seen.ends += 1),
    onUnsupported: () => (seen.unsupported += 1),
    onFollowing: (value, outOfReach) => {
      seen.following.push(value);
      seen.outOfReach = outOfReach;
    },
  });
  return { seen, done, stop: () => controller.abort() };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  host.asked.length = 0;
  host.answers.length = 0;
  app.state = "active";
});
afterEach(() => {
  const left = { listeners: app.listeners.size, timers: vi.getTimerCount() };
  app.listeners.clear();
  vi.useRealTimers();
  expect(left).toEqual({ listeners: 0, timers: 0 });
});

describe("following a running checkout turn", () => {
  it("goes on past the turn's start, shows its words as they come and hands reads back once it ends", async () => {
    host.answers.push(async ({ onFrames, onHeard }: Follow) => {
      onHeard();
      onFrames([{ cursor: 1, event: { kind: "conversation-turn-started" } }, started(2)]);
      await later(500);
      onFrames([words(3, "Hel")]);
      await later(500);
      onFrames([words(4, "lo")]);
      await later(500);
      onFrames([ended(5)]);
      return { status: "closed" };
    });
    const { seen, done } = follow();
    await vi.advanceTimersByTimeAsync(500);
    expect(seen.texts).toEqual(["Hel"]);
    expect(seen.following).toEqual([true]);
    await vi.advanceTimersByTimeAsync(500);
    expect(seen.texts).toEqual(["Hel", "Hello"]);
    await vi.advanceTimersByTimeAsync(500);
    await done;

    expect(host.asked).toHaveLength(1);
    expect(seen).toMatchObject({ following: [true, false], ends: 1 });
    expect(seen.places.at(-1)).toEqual({ cursor: 5, text: "Hello" });
  });

  it("shows what an earlier follow of the turn built, and goes on from its place", async () => {
    host.answers.push(batch(words(8, " world"), ended(9)));
    const { seen, done } = follow({ cursor: 7, text: "Hello" });
    await vi.runAllTimersAsync();
    await done;
    expect(host.asked[0]?.afterCursor).toBe(7);
    expect(seen.texts).toEqual(["Hello", "Hello world"]);
  });

  it("gives the read up while the app is away and goes on from the same place on return", async () => {
    let first: AbortSignal | undefined;
    host.answers.push(async (asked: Follow) => {
      first = asked.signal;
      asked.onHeard();
      asked.onFrames([words(1, "Hel")]);
      return silent(asked);
    });
    const { seen, done } = follow();
    await vi.advanceTimersByTimeAsync(1_000);
    app.state = "background";
    for (const listener of app.listeners) listener("background");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(first?.aborted).toBe(true);
    expect(host.asked).toHaveLength(1);

    host.answers.push(batch(words(2, "lo"), ended(3)));
    app.state = "active";
    for (const listener of app.listeners) listener("active");
    await vi.runAllTimersAsync();
    await done;
    expect(host.asked[1]?.afterCursor).toBe(1);
    expect(seen.texts).toEqual(["Hel", "Hello"]);
    // Leaving the front is no failure: the frames stand in for the reads throughout.
    expect(seen.following).toEqual([true, false]);
  });
});

describe("how often a followed Code reply is drawn", () => {
  it("draws a backlog that arrived together once", async () => {
    const backlog = Array.from({ length: 80 }, (_, index) => words(index + 1, "x"));
    host.answers.push(batch(...backlog), batch(ended(81)));
    const { seen, done } = follow();
    await vi.runAllTimersAsync();
    await done;
    expect(seen.texts).toEqual(["x".repeat(80)]);
  });

  it("gathers fast words, and shows what waited before a step is read and when the answer ends", async () => {
    host.answers.push(
      async ({ onFrames }: Follow) => {
        onFrames([words(1, "a")]);
        for (const [index, word] of ["b", "c", "d"].entries()) {
          await later(10);
          onFrames([words(index + 2, word)]);
        }
        await later(10);
        onFrames([tool(5)]);
        await later(10);
        onFrames([words(6, "e")]);
        return { status: "closed" };
      },
      batch(ended(7)),
    );
    const { seen, done } = follow();
    await vi.advanceTimersByTimeAsync(39);
    expect(seen.texts).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen.texts).toEqual(["a", "abcd"]);
    expect(seen.reads).toBe(1);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.texts).toEqual(["a", "abcd", "abcde"]);
    await vi.runAllTimersAsync();
    await done;
  });

  it("draws nothing more once it is stopped", async () => {
    host.answers.push(async (asked: Follow) => {
      asked.onFrames([words(1, "a")]);
      asked.onFrames([words(2, "b")]);
      return silent(asked);
    });
    const { seen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(10);
    stop();
    await vi.runAllTimersAsync();
    await done;
    expect(seen.texts).toEqual(["a"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("how soon a running checkout turn is read again", () => {
  it("keeps fallback reads alive through a header-only reconnect until a frame arrives", async () => {
    host.answers.push(failed, failed, async (asked: Follow) => {
      asked.onHeard();
      await later(1_000);
      asked.onFrames([words(1, "Back")]);
      return silent(asked);
    });
    const { seen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(4_500);
    expect(host.asked).toHaveLength(3);
    expect(seen.following).toEqual([false]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen.following).toEqual([false, true]);
    expect(seen.texts).toEqual(["Back"]);
    stop();
    await done;
  });

  const gaps = () => host.asked.slice(1).map(({ at }, index) => at - (host.asked[index]?.at ?? 0));

  it("asks again soon after a batch, backs off while the computer answers at once with nothing or fails", async () => {
    host.answers.push(batch(words(1, "a")), batch(), batch(), failed, batch(words(2, "b")));
    const { seen, done } = follow();
    await vi.runAllTimersAsync();
    await done;
    expect(gaps()).toEqual([100, 1_500, 3_000, 6_000, 100]);
    // An answer with nothing in it does not stand in for the window reads.
    expect(seen.following).toEqual([true, false, true, false]);
  });

  it("asks again at once each time the computer held the read of a turn that thinks", async () => {
    host.answers.push(...Array.from({ length: 6 }, () => held(5_000)));
    const { seen, done } = follow();
    await vi.runAllTimersAsync();
    await done;
    expect(gaps()).toEqual([5_000, 5_000, 5_000, 5_000, 5_000, 5_000]);
    expect(seen.following).toEqual([true, false]);
  });

  it("asks again at once behind a full batch and an answer that reached its bound", async () => {
    const hundred = Array.from({ length: 100 }, (_, index) => words(index + 1, "x"));
    host.answers.push(batch(...hundred));
    const { done } = follow();
    await vi.runAllTimersAsync();
    await done;
    expect(gaps()).toEqual([0]);
  });

  it("starts the replay over, on a fresh read, when the computer cannot go on from the place held", async () => {
    host.answers.push(batch(words(1, "Hel")), async () => ({ status: "snapshot-required" }));
    const { seen, done } = follow();
    await vi.runAllTimersAsync();
    await done;
    expect(host.asked.map(({ afterCursor }) => afterCursor)).toEqual([0, 1, 0]);
    expect(seen.reads).toBe(1);
    expect(seen.unsupported).toBe(1);
  });
});

describe("a read of a running checkout turn that hears nothing", () => {
  it("is given up and asked again from the same place, and gives way to the window after one more", async () => {
    host.answers.push(
      async (asked: Follow) => {
        asked.onHeard();
        asked.onFrames([words(1, "a")]);
        return silent(asked);
      },
      silent,
      silent,
      silent,
    );
    const { seen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS - 1);
    expect(host.asked).toHaveLength(1);
    // It had brought words, so they are asked for again at once.
    await vi.advanceTimersByTimeAsync(1);
    expect(host.asked.map(({ afterCursor }) => afterCursor)).toEqual([0, 1]);
    expect(seen).toMatchObject({ following: [true], outOfReach: false });
    await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS);
    expect(seen).toMatchObject({ following: [true, false], outOfReach: true });
    stop();
    await done;
  });

  it("is not given up while more of it keeps arriving, blank lines too", async () => {
    let read: AbortSignal | undefined;
    host.answers.push(async ({ onHeard, signal }: Follow) => {
      read = signal;
      for (let piece = 0; piece < 4; piece += 1) {
        await later(SILENT_THREAD_READ_MS - 1_000);
        onHeard();
      }
      return { status: "unsupported" };
    });
    const { done } = follow();
    await vi.runAllTimersAsync();
    await done;
    expect(read?.aborted).toBe(false);
    expect(host.asked).toHaveLength(1);
  });
});

describe("growing a followed Code reply from its frames", () => {
  it("stops growing the reply after a frame arrives without its text, so the reread reply is not overwritten by a reply missing that text", async () => {
    host.answers.push(
      batch(words(1, "A")),
      batch(words(2)),
      batch(words(3, "CCC")),
      batch(ended(4)),
    );
    const { seen, done } = follow();
    await vi.runAllTimersAsync();
    await done;
    expect(seen.texts).toEqual(["A"]);
    // The missing frame, the text the reply could not grow by, and the end.
    expect(seen.reads).toBe(3);
  });
});
