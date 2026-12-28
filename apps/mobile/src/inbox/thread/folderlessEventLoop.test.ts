import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { FolderlessThreadView } from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** One stream as the computer sees it: frames that arrive together, until it ends. */
interface Open {
  readonly afterSequence: number;
  readonly signal: AbortSignal;
}
type Stream = (open: Open) => AsyncGenerator<ReadonlyArray<Frame>>;
interface Frame {
  readonly sequence: number;
  readonly event: { readonly kind: string; readonly attemptId?: string; readonly text?: string };
}
/** The thread as the phone holds it; `words` stands for its reply. */
interface FakeView {
  readonly lastSequence: number;
  readonly words: string;
  readonly attempt?: { readonly usageLimit?: unknown };
  readonly earlierPage?: boolean;
}

const app = vi.hoisted(() => ({
  state: "active",
  listeners: new Set<(next: string) => void>(),
}));
const host = vi.hoisted(() => ({
  opened: [] as Array<{ readonly at: number; readonly afterSequence: number }>,
  streams: [] as Array<unknown>,
}));

vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return app.state;
    },
    addEventListener: (_event: string, listener: (next: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => app.listeners.delete(listener) };
    },
  },
}));
vi.mock("@octant/client-runtime", () => ({
  // A settled attempt is the frame a held view cannot absorb.
  applyFolderlessAttemptFrame: (view: FakeView, { sequence, event }: Frame) =>
    event.kind === "attempt-settled"
      ? undefined
      : { ...view, lastSequence: sequence, words: view.words + (event.text ?? "*") },
  latestActiveFolderlessAttempt: (view: FakeView) => view.attempt,
  subscribeMobileFolderlessThreadEvents: async function* (open: Open) {
    host.opened.push({ at: Date.now(), afterSequence: open.afterSequence });
    const stream = (host.streams.shift() as Stream | undefined) ?? endless;
    yield* stream(open);
  },
}));

import { runFolderlessEventLoop } from "./folderlessEventLoop";
import { SILENT_THREAD_READ_MS } from "./silence";

function setAppState(next: string): void {
  app.state = next;
  for (const listener of app.listeners) listener(next);
}
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const given = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
const words = (sequence: number, text: string, attemptId = "attempt-1"): Frame => ({
  sequence,
  event: { kind: "attempt-response-appended", attemptId, text },
});
const step = (sequence: number): Frame => ({ sequence, event: { kind: "attempt-tool-step" } });
const settled = (sequence: number): Frame => ({ sequence, event: { kind: "attempt-settled" } });

/** Says nothing until the phone gives it up. */
const endless: Stream = async function* ({ signal }) {
  await given(signal);
};
/** What the computer has at once, and then nothing until the phone gives it up. */
const bringing = (...arrivals: ReadonlyArray<ReadonlyArray<Frame>>): Stream =>
  async function* ({ signal }) {
    yield* arrivals;
    await given(signal);
  };
/** The computer ends a stream after so many quiet seconds. */
const quiet: Stream = async function* ({ signal }) {
  await Promise.race([later(8_000), given(signal)]);
};
/** The computer ends a stream at once with nothing in it. */
const empty: Stream = async function* () {};

function follow(view: Partial<FakeView> = {}) {
  const controller = new AbortController();
  const screen = {
    view: { lastSequence: 2, words: "", ...view } as FakeView,
    // What a read of the newest window answers; undefined when it fails.
    window: undefined as FakeView | undefined,
    shown: [] as string[],
    readsAt: [] as number[],
    reconnecting: [] as boolean[],
    wake: undefined as (() => void) | undefined,
  };
  const done = runFolderlessEventLoop({
    transport: {} as MobileRemoteTransport,
    threadId: "chat-1",
    view: () => screen.view as unknown as FolderlessThreadView,
    reread: async () => {
      screen.readsAt.push(Date.now());
      if (screen.window === undefined) throw new Error("offline");
      return screen.window as unknown as FolderlessThreadView;
    },
    signal: controller.signal,
    onView: (next) => {
      screen.view = next as unknown as FakeView;
      screen.shown.push(screen.view.words);
    },
    onReconnecting: (value) => {
      if (screen.reconnecting.at(-1) !== value) screen.reconnecting.push(value);
    },
    onRest: (wake) => {
      screen.wake = wake;
      return () => {
        screen.wake = undefined;
      };
    },
  });
  return {
    screen,
    stop: async () => {
      controller.abort();
      await vi.advanceTimersByTimeAsync(0);
      await done;
    },
  };
}
const openedAt = () => host.opened.map(({ at }) => at);
const cursors = () => host.opened.map(({ afterSequence }) => afterSequence);

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  app.state = "active";
  host.opened.length = 0;
  host.streams.length = 0;
});
afterEach(() => {
  const left = app.listeners.size;
  app.listeners.clear();
  vi.useRealTimers();
  expect(left).toBe(0);
});

describe("the view a chat's frames grow", () => {
  it("grows from each streamed frame without reading the thread", async () => {
    host.streams.push(bringing([words(3, "Hel")], [step(4)]));
    const { screen, stop } = follow();
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.shown).toEqual(["Hel", "Hel*"]);
    expect(screen.view.lastSequence).toBe(4);
    expect(screen.readsAt).toEqual([]);
    await stop();
  });

  it("is drawn once for a backlog that arrived together", async () => {
    host.streams.push(bringing(Array.from({ length: 200 }, (_, index) => words(3 + index, "x"))));
    const { screen, stop } = follow();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(screen.shown).toEqual(["x".repeat(200)]);
    await stop();
  });

  it("shows first words at once, gathers what follows, and draws them before anything else and at the end", async () => {
    host.streams.push(async function* () {
      yield [words(3, "a")];
      yield [words(4, "b")];
      await later(20);
      yield [words(5, "c")];
      await later(40);
      yield [words(6, "d")];
      yield [step(7)];
      yield [words(8, "e")];
      // Another reply's first words do not wait.
      yield [words(9, "f", "attempt-2")];
      yield [words(10, "g", "attempt-2")];
    });
    const { screen, stop } = follow();
    await vi.advanceTimersByTimeAsync(39);
    expect(screen.shown).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(screen.shown).toEqual(["a", "abc"]);
    await vi.advanceTimersByTimeAsync(20);
    expect(screen.shown.slice(2)).toEqual(["abcd*", "abcd*ef", "abcd*efg"]);
    expect(cursors()).toEqual([2, 10]);
    await stop();
  });

  it("is the one the screen holds now, keeping a page loaded meanwhile", async () => {
    host.streams.push(async function* ({ signal }: Open) {
      await later(10);
      yield [words(3, "a")];
      await given(signal);
    });
    const { screen, stop } = follow();
    // The person loads an earlier page while the stream is quiet.
    screen.view = { ...screen.view, earlierPage: true };
    await vi.advanceTimersByTimeAsync(10);
    expect(screen.view).toMatchObject({ earlierPage: true, words: "a", lastSequence: 3 });
    await stop();
  });

  it("is read again when a frame cannot be applied, with the frames before it drawn first", async () => {
    host.streams.push(bringing([words(5, "a"), settled(6), words(7, "b")]));
    const { screen, stop } = follow();
    screen.window = { lastSequence: 9, words: "whole" };
    await vi.advanceTimersByTimeAsync(1_000);
    expect(screen.shown).toEqual(["a", "whole"]);
    expect(screen.readsAt).toEqual([0]);
    expect(cursors()).toEqual([2, 9]);
    await stop();
  });
});

describe("how soon a chat's stream is opened again", () => {
  it("is at once after one that brought words, and after a wait once one brought none", async () => {
    const ending = (frame: Frame): Stream =>
      async function* () {
        yield [frame];
      };
    host.streams.push(ending(words(3, "a")), ending(words(4, "b")), empty);
    const { stop } = follow();
    await vi.advanceTimersByTimeAsync(700);
    expect(cursors()).toEqual([2, 3, 4]);
    await vi.advanceTimersByTimeAsync(100);
    expect(host.opened).toHaveLength(4);
    await stop();
  });

  it("is at once while an attempt runs and the computer held the quiet stream", async () => {
    host.streams.push(quiet, quiet, quiet, quiet);
    const { stop } = follow({ attempt: {} });
    await vi.advanceTimersByTimeAsync(32_000);
    expect(openedAt()).toEqual([0, 8_000, 16_000, 24_000, 32_000]);
    await stop();
  });

  it("is ever later for a thread with nothing running, or parked at a usage limit", async () => {
    for (const view of [{}, { attempt: { usageLimit: {} } }]) {
      vi.setSystemTime(0);
      host.opened.length = 0;
      host.streams.push(quiet, quiet, quiet);
      const { stop } = follow(view);
      await vi.advanceTimersByTimeAsync(28_500);
      expect(openedAt()).toEqual([0, 8_750, 18_250]);
      await stop();
      host.streams.length = 0;
    }
  });

  it("is ever later while a computer ends each stream at once with nothing", async () => {
    host.streams.push(...Array.from({ length: 10 }, () => empty));
    const { stop } = follow({ attempt: {} });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(openedAt()).toEqual([0, 750, 2_250, 5_250, 11_250]);
    await stop();
  });

  it("is at once when an attempt starts during the wait", async () => {
    host.streams.push(quiet, quiet, quiet);
    const { screen, stop } = follow();
    await vi.advanceTimersByTimeAsync(27_000);
    expect(openedAt()).toEqual([0, 8_750, 18_250]);
    // The third stream ended at 26.25 s, and the wait after it is three seconds.
    host.streams.push(bringing([words(4, "Hi")]));
    screen.view = { ...screen.view, attempt: {} };
    screen.wake?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(openedAt().at(-1)).toBe(27_000);
    expect(screen.shown).toEqual(["Hi"]);
    expect(screen.wake).toBeUndefined();
    await stop();
  });
});

describe("a chat's stream that breaks", () => {
  it("is opened again when the computer goes silent without closing it", async () => {
    host.streams.push(async function* ({ signal }: Open) {
      yield [words(3, "a")];
      // Words within the limit keep it open.
      await later(SILENT_THREAD_READ_MS - 1_000);
      yield [words(4, "b")];
      await given(signal);
    });
    const { screen, stop } = follow();
    screen.window = { lastSequence: 9, words: "whole" };
    await vi.advanceTimersByTimeAsync(2 * SILENT_THREAD_READ_MS - 1_001);
    expect(cursors()).toEqual([2]);
    expect(screen.view.words).toBe("ab");
    await vi.advanceTimersByTimeAsync(1);
    // What was written meanwhile is read, and the stream goes on from there.
    expect(cursors()).toEqual([2, 9]);
    expect(screen.reconnecting).toEqual([]);
    await stop();
  });

  it("is said to reconnect after two failures in a row, until the computer answers", async () => {
    const refused: Stream = async function* () {
      throw new Error("offline");
    };
    host.streams.push(refused, empty);
    const { screen, stop } = follow();
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.reconnecting).toEqual([]);
    // The read before the next stream fails as well.
    await vi.advanceTimersByTimeAsync(750);
    expect(screen.reconnecting).toEqual([true]);
    screen.window = { lastSequence: 2, words: "" };
    await vi.advanceTimersByTimeAsync(1_500);
    expect(screen.reconnecting).toEqual([true, false]);
    expect(host.opened).toHaveLength(2);
    await stop();
  });

  it("counts a silence as a failure though words came before it", async () => {
    host.streams.push(bringing([words(3, "a")]));
    const { screen, stop } = follow({ attempt: {} });
    await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS - 1);
    expect(screen.reconnecting).toEqual([]);
    // The window cannot be read either, so the person is told now.
    await vi.advanceTimersByTimeAsync(1);
    expect(screen.readsAt).toEqual([SILENT_THREAD_READ_MS]);
    expect(screen.reconnecting).toEqual([true]);
    expect(screen.view.words).toBe("a");
    await stop();
  });

  it("says it reconnected with the first words, not when the stream that brings them ends", async () => {
    const fails: Stream = async function* () {
      yield* [] as Frame[][];
      throw new Error("reset");
    };
    host.streams.push(fails, fails, async function* ({ signal }: Open) {
      for (let sequence = 3; !signal.aborted; sequence += 1) {
        await Promise.race([later(1_000), given(signal)]);
        yield [words(sequence, "a")];
      }
    });
    const { screen, stop } = follow({ attempt: {} });
    screen.window = { lastSequence: 2, words: "", attempt: {} };
    await vi.advanceTimersByTimeAsync(2_500);
    expect(screen.reconnecting).toEqual([true]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(screen.view.words).not.toBe("");
    expect(host.opened).toHaveLength(3);
    expect(screen.reconnecting).toEqual([true, false]);
    await stop();
  });

  it("resumes from the last applied frame after backgrounding without a read", async () => {
    host.streams.push(bringing([words(5, "a")]));
    const { screen, stop } = follow();
    await vi.advanceTimersByTimeAsync(0);
    setAppState("background");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(cursors()).toEqual([2]);
    setAppState("active");
    await vi.advanceTimersByTimeAsync(0);
    expect(cursors()).toEqual([2, 5]);
    expect(screen.readsAt).toEqual([]);
    expect(screen.reconnecting).toEqual([]);
    await stop();
  });
});
