import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { FolderTurnStreamFrame } from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the phone opens a stream with, as far as these tests need it. */
interface Follow {
  readonly afterSequence: number;
  readonly onFrames: (frames: ReadonlyArray<unknown>) => void;
  readonly onHeard: () => void;
  readonly signal: AbortSignal;
}
type Answer = (follow: Follow) => Promise<{ readonly status: string }>;

const host = vi.hoisted(() => ({
  opened: [] as Array<{ readonly at: number; readonly afterSequence: number }>,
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
  followMobileFolderTurns: async (follow: Follow) => {
    host.opened.push({ at: Date.now(), afterSequence: follow.afterSequence });
    const answer = host.answers.shift() as Answer | undefined;
    return answer === undefined ? { status: "unsupported" } : answer(follow);
  },
}));

import { SILENT_THREAD_READ_MS } from "./silence";
import {
  MAX_IDLE_WORK_WAIT_MS,
  runFolderTurnFollow,
  UNHEARD_IDLE_WORK_WAIT_MS,
} from "./folderTurnFollow";
import type { WorkFeedPlace } from "./folderTurnRun";

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const words = (sequence: number, text: string, requestId = "req-1") => ({
  kind: "response-delta",
  sequence,
  requestId,
  text,
});
const step = (sequence: number) => ({ kind: "turn-tool-step", sequence, requestId: "req-1" });
const readAgain = (sequence: number) => ({ kind: "snapshot-required", sequence });

/** The stream stays open and says nothing more; one given up ends quietly. */
const silent = async ({ signal }: Follow) => {
  await new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
  return { status: "closed" };
};
const bringing =
  (...frames: ReadonlyArray<unknown>): Answer =>
  async (asked) => {
    asked.onHeard();
    asked.onFrames(frames);
    return silent(asked);
  };

/** A thread's turns as the phone holds them: the words, and where they stand in the feed. */
function follow(
  input: {
    readonly place?: WorkFeedPlace;
    readonly feed?: WorkFeedPlace;
    readonly underWay?: boolean;
    readonly rereadHangs?: boolean;
  } = {},
) {
  const controller = new AbortController();
  const screen = {
    place: input.place ?? (10 as WorkFeedPlace),
    // Where a read of the computer stands.
    feed: input.feed ?? (20 as WorkFeedPlace),
    answersReads: true,
    draws: [] as string[],
    readsAt: [] as number[],
    following: [] as boolean[],
    outOfReach: false,
    underWay: input.underWay ?? true,
    wake: undefined as (() => void) | undefined,
  };
  const done = runFolderTurnFollow({
    transport: {} as MobileRemoteTransport,
    threadId: "work-1",
    signal: controller.signal,
    place: () => screen.place,
    grow: (frames: ReadonlyArray<FolderTurnStreamFrame>) => {
      const kept = frames.filter((frame) => frame.kind !== "snapshot-required");
      if (kept.length > 0) {
        screen.draws.push(
          kept.map((frame) => (frame.kind === "response-delta" ? frame.text : "*")).join(""),
        );
        screen.place = kept.at(-1)?.sequence ?? screen.place;
      }
      return kept.length === frames.length;
    },
    onLost: () => {
      screen.place = "unknown";
    },
    reread: async () => {
      screen.readsAt.push(Date.now());
      if (input.rereadHangs === true) return new Promise<boolean>(() => undefined);
      if (!screen.answersReads) return false;
      screen.place = screen.feed;
      return true;
    },
    underWay: () => screen.underWay,
    onRest: (wake) => {
      screen.wake = wake;
      return () => {
        screen.wake = undefined;
      };
    },
    onFollowing: (value, outOfReach) => {
      screen.following.push(value);
      screen.outOfReach = outOfReach;
    },
  });
  return { screen, done, stop: () => controller.abort() };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  host.opened.length = 0;
  host.answers.length = 0;
  app.state = "active";
});
afterEach(() => {
  const left = { listeners: app.listeners.size, timers: vi.getTimerCount() };
  app.listeners.clear();
  vi.useRealTimers();
  expect(left).toEqual({ listeners: 0, timers: 0 });
});

describe("following a running folder turn", () => {
  it("opens one stream from where the read stands and draws the words as they come", async () => {
    host.answers.push(async (asked: Follow) => {
      asked.onHeard();
      asked.onFrames([words(11, "Hel")]);
      await later(300);
      asked.onFrames([words(12, "lo")]);
      return silent(asked);
    });
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.draws).toEqual(["Hel"]);
    expect(screen.following).toEqual([true]);
    await vi.advanceTimersByTimeAsync(300);
    expect(screen.draws).toEqual(["Hel", "lo"]);
    expect(host.opened).toEqual([{ at: 0, afterSequence: 10 }]);
    expect(screen.readsAt).toEqual([]);
    stop();
    await done;
  });

  it("stays open through a turn that only thinks, on the computer's blank lines", async () => {
    host.answers.push(async ({ onHeard, signal }: Follow) => {
      while (!signal.aborted) {
        await later(5_000);
        onHeard();
      }
      return { status: "closed" };
    });
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(host.opened).toHaveLength(1);
    expect(screen.following).toEqual([true]);
    stop();
    await vi.advanceTimersByTimeAsync(5_000);
    await done;
  });

  it("draws a backlog once, gathers fast words, and draws them before a step", async () => {
    host.answers.push(async (asked: Follow) => {
      asked.onFrames(Array.from({ length: 200 }, (_, index) => words(11 + index, "x")));
      await later(10);
      asked.onFrames([words(211, "a")]);
      await later(10);
      asked.onFrames([words(212, "b")]);
      await later(60);
      asked.onFrames([words(213, "c")]);
      await later(20);
      asked.onFrames([words(214, "d")]);
      asked.onFrames([step(215)]);
      asked.onFrames([words(216, "e")]);
      // The first words of another reply do not wait.
      asked.onFrames([words(217, "f", "req-2")]);
      return silent(asked);
    });
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.draws).toEqual(["x".repeat(200)]);
    await vi.advanceTimersByTimeAsync(39);
    expect(screen.draws).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(screen.draws.slice(1)).toEqual(["ab"]);
    await vi.advanceTimersByTimeAsync(60);
    expect(screen.draws.slice(2)).toEqual(["c", "d*", "ef"]);
    stop();
    await done;
  });

  it("leaves a computer without the feed, or without the stream, to the reads", async () => {
    const withoutFeed = follow({ place: "none" });
    await withoutFeed.done;
    expect(host.opened).toHaveLength(0);
    expect(withoutFeed.screen.following).toEqual([false]);

    const withoutStream = follow();
    await withoutStream.done;
    expect(host.opened).toHaveLength(1);
    expect(withoutStream.screen.following).toEqual([false]);
  });
});

describe("a Work stream that ends", () => {
  it("reads the turns again before it opens another, at once after one that brought words", async () => {
    host.answers.push(async (asked: Follow) => {
      asked.onFrames([words(11, "a")]);
      await later(10);
      asked.onFrames([words(12, "b")]);
      throw new Error("reset");
    }, silent);
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(10);
    // What waited for its turn is drawn before the read replaces it.
    expect(screen.draws).toEqual(["a", "b"]);
    expect(screen.readsAt).toEqual([10]);
    expect(host.opened).toEqual([
      { at: 0, afterSequence: 10 },
      { at: 10, afterSequence: 20 },
    ]);
    // The reads of a live turn stay off meanwhile.
    expect(screen.following).toEqual([true]);
    stop();
    await done;
  });

  it("reads again at once when the computer says to, and less often when it says nothing else", async () => {
    host.answers.push(
      bringing(readAgain(3)),
      bringing(readAgain(3)),
      bringing(readAgain(3)),
      bringing(words(21, "a")),
    );
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(host.opened.map(({ at }) => at).slice(0, 4)).toEqual([0, 0, 1_500, 4_500]);
    expect(host.opened.map(({ afterSequence }) => afterSequence)).toEqual(
      expect.arrayContaining([10, 20]),
    );
    expect(screen.following.slice(0, 3)).toEqual([true, false, true]);
    expect(screen.draws).toEqual(["a"]);
    stop();
    await done;
  });

  it("gives way to the reads after two failures in a row and comes back with the frames", async () => {
    const refused: Answer = async () => {
      throw new Error("offline");
    };
    host.answers.push(refused, refused, refused, bringing(words(21, "a")));
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.following).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(screen.following).toEqual([false]);
    await vi.advanceTimersByTimeAsync(3_000 + 6_000);
    expect(host.opened.map(({ at }) => at)).toEqual([0, 1_500, 4_500, 10_500]);
    expect(screen.following).toEqual([false, true]);
    stop();
    await done;
  });

  it("keeps fallback reads alive through a header-only reconnect until a frame arrives", async () => {
    const broken: Answer = async () => {
      throw new Error("offline");
    };
    host.answers.push(broken, broken, async (asked: Follow) => {
      asked.onHeard();
      await later(1_000);
      asked.onFrames([words(21, "Back")]);
      return silent(asked);
    });
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(4_500);
    expect(host.opened).toHaveLength(3);
    expect(screen.following).toEqual([false]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(screen.following).toEqual([false, true]);
    expect(screen.draws).toEqual(["Back"]);
    stop();
    await done;
  });

  it("waits longer each time the read fails too", async () => {
    const { screen, done, stop } = follow({ place: "unknown" });
    screen.answersReads = false;
    await vi.advanceTimersByTimeAsync(11_000);
    expect(screen.readsAt).toEqual([0, 1_500, 4_500, 10_500]);
    expect(host.opened).toHaveLength(0);
    stop();
    await done;
  });

  it("does not take a stream that closes at once with nothing for one that brings the turn", async () => {
    const closed: Answer = async ({ onHeard }) => {
      onHeard();
      return { status: "closed" };
    };
    host.answers.push(closed, closed, closed);
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(host.opened.map(({ at }) => at)).toEqual([0, 1_500, 4_500]);
    expect(screen.following).toEqual([true, false]);
    stop();
    await done;
  });

  it("gives up one that went silent", async () => {
    let read: AbortSignal | undefined;
    host.answers.push(async (asked: Follow) => {
      read = asked.signal;
      asked.onFrames([words(11, "a")]);
      return silent(asked);
    }, silent);
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS - 1);
    expect(read?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(read?.aborted).toBe(true);
    expect(screen.readsAt).toEqual([SILENT_THREAD_READ_MS]);
    expect(host.opened).toHaveLength(2);
    stop();
    await done;
  });

  it("says the computer is out of reach once the read after the silence goes unanswered too", async () => {
    host.answers.push(bringing(words(11, "a")));
    const { screen, done, stop } = follow({ rereadHangs: true });
    await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS);
    expect(screen.readsAt).toEqual([SILENT_THREAD_READ_MS]);
    expect(screen).toMatchObject({ following: [true], outOfReach: false });
    await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS);
    expect(screen).toMatchObject({ following: [true, false], outOfReach: true });
    stop();
    await done;
  });

  it("closes the stream behind an app that left the front, and reads again on return", async () => {
    host.answers.push(bringing(words(11, "a")), bringing(words(21, "b")));
    const { screen, done, stop } = follow();
    await vi.advanceTimersByTimeAsync(1_000);
    app.state = "background";
    for (const listener of app.listeners) listener("background");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(screen.readsAt).toEqual([]);
    expect(host.opened).toHaveLength(1);
    app.state = "active";
    for (const listener of app.listeners) listener("active");
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.readsAt).toEqual([61_000]);
    expect(screen.draws).toEqual(["a", "b"]);
    expect(screen.following).toEqual([true]);
    stop();
    await done;
  });
});

describe("a folder thread at rest", () => {
  const closed: Answer = async ({ onHeard }) => {
    onHeard();
    return { status: "closed" };
  };
  /** The waits between one stream's end and the next one's opening. */
  const waits = (openForMs: number) =>
    host.opened.slice(1).map(({ at }, index) => at - (host.opened[index]?.at ?? 0) - openForMs);

  it("keeps the stream its computer holds, and opens the next at once when that one ends", async () => {
    const quiet: Answer = async ({ onHeard }) => {
      for (let line = 0; line < 60; line += 1) {
        await later(5_000);
        onHeard();
      }
      return { status: "closed" };
    };
    host.answers.push(quiet, quiet, silent);
    const { screen, done, stop } = follow({ underWay: false });
    await vi.advanceTimersByTimeAsync(601_000);
    expect(host.opened.map(({ at }) => at)).toEqual([0, 300_000, 600_000]);
    expect(screen.following).toEqual([true]);
    stop();
    await done;
  });

  it("asks a computer that says nothing until a turn runs ever less often", async () => {
    host.answers.push(...Array.from({ length: 6 }, () => silent));
    const { screen, done, stop } = follow({ underWay: false });
    await vi.advanceTimersByTimeAsync(1_300_000);
    expect(waits(SILENT_THREAD_READ_MS)).toEqual([
      UNHEARD_IDLE_WORK_WAIT_MS,
      2 * UNHEARD_IDLE_WORK_WAIT_MS,
      4 * UNHEARD_IDLE_WORK_WAIT_MS,
      MAX_IDLE_WORK_WAIT_MS,
      MAX_IDLE_WORK_WAIT_MS,
    ]);
    // One small read before each stream, and no word of a lost computer.
    expect(screen.readsAt).toHaveLength(5);
    expect(screen).toMatchObject({ following: [false], outOfReach: false });
    stop();
    await done;
  });

  it("does the same when the computer has no place for the stream, or cannot be read", async () => {
    host.answers.push(...Array.from({ length: 40 }, () => closed));
    const refused = follow({ underWay: false });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(host.opened.length).toBeLessThan(25);
    expect(waits(0).at(-1)).toBe(MAX_IDLE_WORK_WAIT_MS);
    refused.stop();
    await refused.done;

    const offline = follow({ place: "unknown", underWay: false });
    offline.screen.answersReads = false;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(offline.screen.readsAt.length).toBeLessThan(25);
    offline.stop();
    await offline.done;
  });

  it("is followed again at once when a turn starts here, and then as closely as any", async () => {
    host.answers.push(silent, bringing(words(21, "a")));
    const { screen, done, stop } = follow({ underWay: false });
    await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS + 1_000);
    expect(host.opened).toHaveLength(1);
    screen.underWay = true;
    screen.wake?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.opened).toHaveLength(2);
    expect(screen.wake).toBeUndefined();
    expect(screen.draws).toEqual(["a"]);
    expect(screen.following).toEqual([false, true]);
    stop();
    await done;
  });
});
