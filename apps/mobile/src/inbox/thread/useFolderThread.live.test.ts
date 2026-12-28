// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recentThreadTestSession } from "./recentThreadViews.test-support";
import { REPLY_SHOW_INTERVAL_MS } from "./replyPace";
import { createSelectedThreadGuard } from "./selectedThreadGuard";
import { SILENT_THREAD_READ_MS } from "./silence";
import {
  QUEUED_FOLDER_TURN_READ_MS,
  useFolderThread,
  WORK_METADATA_REFRESH_INTERVAL_MS,
} from "./useFolderThread";

/** One stream the phone opened, as the computer sees it. */
interface Stream {
  readonly afterSequence: number;
  readonly signal: AbortSignal;
  /** Frames that arrive together. */
  readonly send: (...frames: ReadonlyArray<unknown>) => void;
  readonly breakOff: () => void;
  /** A blank line every five seconds, so many times. */
  readonly quiet: (lines: number) => void;
  readonly open: () => boolean;
}
interface Window {
  readonly turns: ReadonlyArray<Record<string, unknown>>;
  readonly hasEarlier: boolean;
  readonly liveCursor?: number;
}

const host = vi.hoisted(() => ({
  streams: [] as Array<unknown>,
  records: 0,
  version: 1,
  window: undefined as unknown,
  earlier: undefined as unknown,
  // Reads of a whole newest window, and of the last few turns alone.
  windows: 0,
  newest: 0,
  // While set, reads of the newest window wait here until the test answers them.
  waiting: undefined as undefined | Array<(window: unknown) => void>,
  sent: undefined as unknown,
}));
const streams = host.streams as Stream[];

vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  loadMobileFolderThread: async () => {
    host.records += 1;
    return { id: "work-1", version: host.version };
  },
  loadMobileFolderTurns: async (
    _transport: unknown,
    _threadId: string,
    options?: { readonly before?: string; readonly limit?: number },
  ) => {
    if (options?.before !== undefined) return host.earlier;
    const limit = options?.limit;
    if (limit === undefined) host.windows += 1;
    else host.newest += 1;
    const waiting = host.waiting;
    const window = (
      waiting === undefined
        ? host.window
        : await new Promise<unknown>((resolve) => {
            waiting.push(resolve);
          })
    ) as Window;
    if (limit === undefined || window.turns.length <= limit) return window;
    return { ...window, turns: window.turns.slice(-limit), hasEarlier: true };
  },
  sendMobileFolderTurn: async () => host.sent,
  followMobileFolderTurns: (input: {
    readonly afterSequence: number;
    readonly signal: AbortSignal;
    readonly onFrames: (frames: ReadonlyArray<unknown>) => void;
    readonly onHeard: () => void;
  }) =>
    new Promise((resolve, reject) => {
      let broken = false;
      input.signal.addEventListener("abort", () => resolve({ status: "closed" }), { once: true });
      input.onHeard();
      host.streams.push({
        afterSequence: input.afterSequence,
        signal: input.signal,
        send: (...frames: ReadonlyArray<unknown>) => {
          if (!input.signal.aborted) input.onFrames(frames);
        },
        quiet: (lines: number) => {
          for (let line = 1; line <= lines; line += 1) setTimeout(input.onHeard, line * 5_000);
        },
        breakOff: () => {
          broken = true;
          reject(new Error("reset"));
        },
        open: () => !broken && !input.signal.aborted,
      } satisfies Stream);
    }),
}));
vi.mock("./workFollowUpTarget", () => ({
  workFollowUpTarget: (thread: unknown) => ({ status: "ready", thread }),
}));
vi.mock("./useThreadAttachments", () => ({
  useThreadAttachments: () => ({ pending: [], sent: vi.fn() }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const turn = (id: string, status: string, response = "") => ({
  turnId: id,
  requestId: `req-${id}`,
  status,
  updatedAt: "2026-12-14T08:00:00.000Z",
  response,
  transcript: [],
});
const words = (sequence: number, text: string, id = "b") => ({
  kind: "response-delta",
  sequence,
  threadId: "work-1",
  requestId: `req-${id}`,
  text,
});
const settled = (sequence: number, response: string, id = "b") => ({
  kind: "turn-settled",
  sequence,
  threadId: "work-1",
  turn: turn(id, "completed", response),
});
const windowOf = (liveCursor: number | undefined, ...turns: Window["turns"]): Window => ({
  turns,
  hasEarlier: false,
  ...(liveCursor === undefined ? {} : { liveCursor }),
});

let latest: ReturnType<typeof useFolderThread>;
/** Every version of the turns a render drew. */
const drawn = new Set<unknown>();
let root: Root;
let transport: MobileRemoteTransport;
const guard = createSelectedThreadGuard();
const ui = { setBusy: () => undefined, setError: () => undefined };

function Harness(props: {
  readonly over: MobileRemoteTransport;
  readonly recent?: ReturnType<typeof recentThreadTestSession>;
  readonly shown?: boolean;
}) {
  latest = useFolderThread({
    transport: props.over,
    target: { identity: "host:work-1", hostId: "host", threadId: "work-1", mode: "work" },
    guard,
    ui,
    ...(props.recent === undefined ? {} : { recent: props.recent }),
    ...(props.shown === undefined ? {} : { shown: props.shown }),
    gate: { allowProductMutations: true, message: "" },
    prompt: "Go on",
    typedScope: "thread:host:work-1",
    setPrompt: () => undefined,
  });
  drawn.add(latest.turns);
  return null;
}
const shown = () => latest.turns?.map((entry) => `${String(entry.turnId)}:${entry.response ?? ""}`);
const render = (recent?: ReturnType<typeof recentThreadTestSession>) =>
  act(async () =>
    root.render(
      createElement(Harness, { over: transport, ...(recent === undefined ? {} : { recent }) }),
    ),
  );
/** Put another screen over the thread, or take it away. */
const cover = (covered: boolean) =>
  act(async () => root.render(createElement(Harness, { over: transport, shown: !covered })));
/** Open the thread on a running turn, following it. */
async function openRunning(window: Window) {
  host.window = window;
  await render();
  await act(async () => void (await latest.refresh()));
}
/** Frames that arrive together, and the wait after which any words among them are drawn. */
const send = (stream: Stream | undefined, ...frames: ReadonlyArray<unknown>) =>
  act(async () => {
    stream?.send(...frames);
    await vi.advanceTimersByTimeAsync(REPLY_SHOW_INTERVAL_MS);
  });

beforeEach(() => {
  vi.useFakeTimers();
  guard.select("host:work-1");
  transport = { hostId: "host", authenticatedFetch: vi.fn() };
  Object.assign(host, {
    records: 0,
    version: 1,
    windows: 0,
    newest: 0,
    waiting: undefined,
    window: undefined,
    earlier: undefined,
    sent: undefined,
  });
  host.streams.length = 0;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  const open = streams.filter((stream) => stream.open());
  vi.useRealTimers();
  expect(open).toEqual([]);
});

it("grows a running turn from its frames without another window read, and reads the record and the last turns on its cadence", async () => {
  await openRunning(windowOf(4, turn("a", "completed", "One."), turn("b", "running", "Hel")));
  expect(streams).toHaveLength(1);
  expect(streams[0]?.afterSequence).toBe(4);
  expect(latest).toMatchObject({ live: true, rereads: false });
  expect(host).toMatchObject({ windows: 1, records: 1 });
  const settledTurn = latest.turns?.[0];

  await send(streams[0], words(5, "lo"));
  expect(shown()).toEqual(["a:One.", "b:Hello"]);
  // The row of a turn that did not change is not drawn again.
  expect(latest.turns?.[0]).toBe(settledTurn);

  host.version = 2;
  await act(async () => vi.advanceTimersByTimeAsync(WORK_METADATA_REFRESH_INTERVAL_MS));
  expect(host).toMatchObject({ windows: 1, newest: 1, records: 2 });
  expect(latest.thread?.version).toBe(2);
});

it("shows a settled turn at once, and a queued message's turn soon after it", async () => {
  await openRunning(windowOf(4, turn("b", "running", "Hel")));
  host.window = windowOf(6, turn("b", "completed", "Hello."));
  await send(streams[0], words(5, "lo"), settled(6, "Hello."));
  expect(shown()).toEqual(["b:Hello."]);
  expect(latest).toMatchObject({ live: false, rereads: false });
  expect(host).toMatchObject({ windows: 2, newest: 0, records: 2 });

  // The computer starts what waited in the queue a moment after the turn before it.
  host.window = windowOf(6, turn("b", "completed", "Hello."), turn("c", "accepted"));
  await act(async () => vi.advanceTimersByTimeAsync(QUEUED_FOLDER_TURN_READ_MS));
  expect(shown()).toEqual(["b:Hello.", "c:"]);
  expect(latest).toMatchObject({ live: true, rereads: false });
  await send(streams[0], words(7, "Next", "c"));
  expect(shown()).toEqual(["b:Hello.", "c:Next"]);
  expect(host.windows).toBe(2);
});

it("keeps its stream on a thread at rest, and shows a turn that another device starts", async () => {
  await openRunning(windowOf(4, turn("a", "completed", "One.")));
  expect(streams.map((stream) => stream.afterSequence)).toEqual([4]);
  expect(latest).toMatchObject({ live: false, rereads: false });
  streams[0]?.quiet(60);
  await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000));
  // A thread nobody works on costs nothing but the open stream.
  expect(host).toMatchObject({ windows: 1, newest: 0, records: 1 });
  expect(streams).toHaveLength(1);

  host.window = windowOf(6, turn("a", "completed", "One."), turn("b", "running", "He"));
  await send(streams[0], words(5, "He"));
  expect(shown()).toEqual(["a:One.", "b:He"]);
  expect(latest.live).toBe(true);
  expect(streams.map((stream) => stream.afterSequence)).toEqual([4, 6]);
});

it("shows the subagents a running turn waits on, also while its words never pause", async () => {
  const children = (count: number) => ({
    updatedAt: `2026-12-14T08:00:0${count}.000Z`,
    childObservations: {
      truncated: false,
      children: Array.from({ length: count }, (_, index) => ({ childAgentId: `child-${index}` })),
    },
  });
  const waitsOn = () => latest.turns?.at(-1)?.childObservations?.children.length ?? 0;
  await openRunning(windowOf(4, turn("b", "running", "Hel")));
  host.window = windowOf(4, { ...turn("b", "running", "Hel"), ...children(1) });
  await act(async () => vi.advanceTimersByTimeAsync(WORK_METADATA_REFRESH_INTERVAL_MS));
  expect(waitsOn()).toBe(1);

  const waiting: Array<(window: unknown) => void> = [];
  host.waiting = waiting;
  await act(async () => vi.advanceTimersByTimeAsync(WORK_METADATA_REFRESH_INTERVAL_MS));
  await send(streams[0], words(5, "lo"));
  await act(async () =>
    waiting[0]?.(
      windowOf(4, {
        ...turn("b", "running", "Hel"),
        ...children(2),
        strictKept: { sandbox: "off" },
      }),
    ),
  );
  expect(waitsOn()).toBe(2);
  expect(latest.turns?.at(-1)).toMatchObject({ strictKept: { sandbox: "off" } });
  expect(shown()).toEqual(["b:Hello"]);
});

it("reads the whole window once the last turns no longer reach the ones it holds", async () => {
  await openRunning(windowOf(4, turn("a", "completed", "One."), turn("b", "running")));
  host.window = windowOf(
    4,
    ...["a", "b", "c", "d", "e"].map((id) => turn(id, "completed", id)),
    turn("f", "running"),
  );
  await act(async () => vi.advanceTimersByTimeAsync(WORK_METADATA_REFRESH_INTERVAL_MS));
  expect(host).toMatchObject({ windows: 2, newest: 1 });
  expect(shown()).toEqual(["a:a", "b:b", "c:c", "d:d", "e:e", "f:"]);
});

it("asks again when the read after a broken stream goes unanswered, and does not wait for it twice", async () => {
  await openRunning(windowOf(4, turn("b", "running", "Hel")));
  const waiting: Array<(window: unknown) => void> = [];
  await send(streams[0], words(5, "l"));
  host.waiting = waiting;
  await act(async () => streams[0]?.breakOff());
  expect(waiting).toHaveLength(1);
  await act(async () => vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS - 1));
  expect(waiting).toHaveLength(1);
  host.waiting = undefined;
  host.window = windowOf(9, turn("b", "running", "Hello"));
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(shown()).toEqual(["b:Hello"]);
  expect(streams.map((stream) => stream.afterSequence)).toEqual([4, 9]);
  // The one given up may still land, and is older than what is shown.
  await act(async () => waiting[0]?.(windowOf(5, turn("b", "running", "Hell"))));
  expect(shown()).toEqual(["b:Hello"]);
});

it("reads only the last turns after a broken stream, and the window when they do not reach what it holds", async () => {
  await openRunning(windowOf(4, turn("a", "completed", "One."), turn("b", "running", "Hel")));
  host.window = windowOf(6, turn("a", "completed", "One."), turn("b", "running", "Hello"));
  await send(streams[0], words(5, "l"));
  await act(async () => streams[0]?.breakOff());
  expect(host).toMatchObject({ windows: 1, newest: 1 });
  expect(shown()).toEqual(["a:One.", "b:Hello"]);

  // The running turn itself fell out of the last few, so they cannot say how it ended.
  host.window = windowOf(20, ...["a", "b", "c", "d", "e"].map((id) => turn(id, "completed", id)));
  await send(streams[1], words(7, "!"));
  await act(async () => streams[1]?.breakOff());
  expect(host).toMatchObject({ windows: 2, newest: 2 });
  expect(shown()).toEqual(["a:a", "b:b", "c:c", "d:d", "e:e"]);
});

it("reads the turns again when frames between the ones it holds and the next are missing", async () => {
  await openRunning(windowOf(4, turn("b", "running", "Hel")));
  host.window = windowOf(7, turn("b", "running", "Hello you"));
  await send(streams[0], words(5, "lo"), words(7, "you"));
  expect(shown()).toEqual(["b:Hello you"]);
  expect(streams.map((stream) => stream.afterSequence)).toEqual([4, 7]);
});

it("looks for a queued message's turn also when a read, not a frame, says the turn before it ended", async () => {
  await openRunning(windowOf(4, turn("b", "running", "Hel")));
  host.window = windowOf(6, turn("b", "completed", "Hello."));
  await act(async () => void (await latest.refresh({ quiet: true, transcriptOnly: true })));
  expect(shown()).toEqual(["b:Hello."]);
  host.window = windowOf(6, turn("b", "completed", "Hello."), turn("c", "accepted"));
  await act(async () => vi.advanceTimersByTimeAsync(QUEUED_FOLDER_TURN_READ_MS));
  expect(shown()).toEqual(["b:Hello.", "c:"]);
  // Nothing more is read for a turn that ended long ago.
  host.newest = 0;
  await act(async () => void (await latest.refresh({ quiet: true, transcriptOnly: true })));
  await act(async () => vi.advanceTimersByTimeAsync(QUEUED_FOLDER_TURN_READ_MS));
  expect(host.newest).toBe(0);
});

it("follows nothing while another screen covers it, and catches up from the last turns on return", async () => {
  await openRunning(windowOf(4, turn("a", "completed", "One."), turn("b", "running", "Hel")));
  await cover(true);
  expect(streams[0]?.open()).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(streams).toHaveLength(1);
  expect(host).toMatchObject({ windows: 1, newest: 0, records: 1 });

  host.window = windowOf(9, turn("a", "completed", "One."), turn("b", "running", "Hello you"));
  await cover(false);
  expect(host).toMatchObject({ windows: 1, newest: 1 });
  expect(shown()).toEqual(["a:One.", "b:Hello you"]);
  expect(streams.map((stream) => stream.afterSequence)).toEqual([4, 9]);
  expect(latest).toMatchObject({ live: true, rereads: false });
});

it("follows the turn of a message sent while it had stopped asking so often", async () => {
  await openRunning(windowOf(4, turn("a", "completed", "One.")));
  await act(async () => streams[0]?.breakOff());
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  await act(async () => streams[1]?.breakOff());
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(streams).toHaveLength(2);
  host.sent = turn("b", "accepted");
  host.window = windowOf(5, turn("a", "completed", "One."), turn("b", "running"));
  await act(async () => void (await latest.sendFollowUp()));
  expect(streams).toHaveLength(3);
  await send(streams[2], words(6, "Two"));
  expect(shown()).toEqual(["a:One.", "b:Two"]);
});

it("says the computer is out of reach once its stream and the read after it go silent, until a read lands", async () => {
  await openRunning(windowOf(4, turn("b", "running", "Hel")));
  await send(streams[0], words(5, "l"));
  const waiting: Array<(window: unknown) => void> = [];
  host.waiting = waiting;
  await act(async () => vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS));
  expect(latest).toMatchObject({ rereads: false, outOfReach: false });
  await act(async () => vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS));
  expect(latest).toMatchObject({ rereads: true, outOfReach: true });
  host.waiting = undefined;
  host.window = windowOf(9, turn("b", "running", "Hello"));
  await act(async () => void (await latest.refresh({ quiet: true, transcriptOnly: true })));
  expect(latest.outOfReach).toBe(false);
  expect(shown()).toEqual(["b:Hello"]);
});

it("does not say the computer is out of reach once a message has reached it", async () => {
  await openRunning(windowOf(4, turn("a", "completed", "One.")));
  await act(async () => streams[0]?.quiet(1));
  host.waiting = [];
  await act(async () => vi.advanceTimersByTimeAsync(5_000 + 2 * SILENT_THREAD_READ_MS));
  expect(latest).toMatchObject({ live: false, outOfReach: true });
  host.sent = turn("b", "accepted");
  await act(async () => void (await latest.sendFollowUp()));
  expect(latest).toMatchObject({ live: true, outOfReach: false });
});

it("draws the many frames of a backlog in one change", async () => {
  await openRunning(windowOf(4, turn("b", "running")));
  drawn.clear();
  await send(streams[0], ...Array.from({ length: 200 }, (_, index) => words(5 + index, "x")));
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(drawn.size).toBe(1);
  expect(shown()).toEqual([`b:${"x".repeat(200)}`]);
});

it("drops a read that lacks words the frames brought, and takes one that holds them", async () => {
  await openRunning(windowOf(4, turn("b", "running", "Hel")));
  const waiting: Array<(window: unknown) => void> = [];
  host.waiting = waiting;
  let older: Promise<unknown> | undefined;
  let current: Promise<unknown> | undefined;
  await act(async () => {
    older = latest.refresh({ quiet: true, transcriptOnly: true });
    current = latest.refresh({ quiet: true, transcriptOnly: true });
  });
  await send(streams[0], words(5, "lo"), words(6, " you"));

  await act(async () => {
    waiting[0]?.(windowOf(5, turn("b", "running", "Hello")));
    await older;
  });
  expect(shown()).toEqual(["b:Hello you"]);

  // This one was answered after a frame still on its way to the phone.
  await act(async () => {
    waiting[1]?.(windowOf(7, turn("b", "running", "Hello you all")));
    await current;
  });
  expect(shown()).toEqual(["b:Hello you all"]);
  await send(streams[0], words(7, " all"), words(8, "."));
  expect(shown()).toEqual(["b:Hello you all."]);
  expect(streams).toHaveLength(1);
});

it("takes the first read after a broken stream whole, and none that started before the break", async () => {
  await openRunning(windowOf(40, turn("b", "running", "Hel")));
  await send(streams[0], words(41, "lo"));
  const waiting: Array<(window: unknown) => void> = [];
  host.waiting = waiting;
  await act(async () => void latest.refresh({ quiet: true, transcriptOnly: true }));

  await act(async () => streams[0]?.breakOff());
  expect(waiting).toHaveLength(2);
  await act(async () => waiting[0]?.(windowOf(40, turn("b", "running", "Hel"))));
  expect(shown()).toEqual(["b:Hello"]);
  expect(streams).toHaveLength(1);

  // The computer started again: its feed counts from one, and the turn was cut off.
  await act(async () =>
    waiting[1]?.(windowOf(2, turn("b", "failed", "Hello"), turn("c", "running", "New"))),
  );
  expect(shown()).toEqual(["b:Hello", "c:New"]);
  expect(streams).toHaveLength(2);
  expect(streams[1]?.afterSequence).toBe(2);
  await send(streams[1], words(3, " words", "c"));
  expect(shown()).toEqual(["b:Hello", "c:New words"]);
});

it("reads the turns again when the computer says so or a frame is about a turn it lacks", async () => {
  await openRunning(windowOf(4, turn("b", "running", "Hel")));
  host.window = windowOf(5, {
    ...turn("b", "running", "Hel"),
    steeredMessages: [{ text: "And?" }],
  });
  await send(streams[0], { kind: "snapshot-required", sequence: 5, threadId: "work-1" });
  expect(latest.turns?.[0]).toMatchObject({ steeredMessages: [{ text: "And?" }] });
  expect(streams.map((stream) => stream.afterSequence)).toEqual([4, 5]);

  await send(streams[1], words(6, "lo"));
  host.window = windowOf(8, turn("b", "running", "Hello"), turn("c", "running", "Hi"));
  await send(streams[1], words(7, "Hi", "c"));
  expect(shown()).toEqual(["b:Hello", "c:Hi"]);
  expect(streams.at(-1)?.afterSequence).toBe(8);
});

it("keeps an earlier page that lands between the frames", async () => {
  await openRunning({ ...windowOf(4, turn("b", "running", "Hel")), hasEarlier: true });
  host.earlier = { turns: [turn("a", "completed", "One.")], hasEarlier: false };
  await act(async () => {
    const paged = latest.loadEarlier();
    streams[0]?.send(words(5, "lo"));
    await paged;
  });
  await send(streams[0], words(6, "!"));
  expect(shown()).toEqual(["a:One.", "b:Hello!"]);
  expect(latest.hasEarlier).toBe(false);
});

it("follows a message it sent from the place it knew, and keeps its turn when an older read lands", async () => {
  await openRunning(windowOf(4, turn("a", "completed", "One.")));
  const waiting: Array<(window: unknown) => void> = [];
  host.waiting = waiting;
  await act(async () => void latest.refresh({ quiet: true }));
  host.sent = turn("b", "accepted");
  await act(async () => void (await latest.sendFollowUp()));
  expect(latest).toMatchObject({ live: true, rereads: false });
  expect(streams.map((stream) => stream.afterSequence)).toEqual([4]);

  await act(async () => waiting[0]?.(windowOf(4, turn("a", "completed", "One."))));
  await send(streams[0], words(5, "Hel"));
  expect(shown()).toEqual(["a:One.", "b:Hel"]);
});

it("opens no stream for a thread shown from memory until the computer has answered", async () => {
  const recent = recentThreadTestSession();
  host.window = windowOf(4, turn("b", "running", "Hel"));
  await render(recent);
  await act(async () => void (await latest.refresh()));
  act(() => root.unmount());
  expect(streams).toHaveLength(1);

  root = createRoot(document.createElement("div"));
  await render(recent);
  expect(latest).toMatchObject({ fromMemory: true, live: false, rereads: false });
  expect(streams).toHaveLength(1);
  host.window = windowOf(9, turn("b", "running", "Hello"));
  await act(async () => void (await latest.refresh({ quiet: true })));
  expect(latest.fromMemory).toBe(false);
  expect(streams.map((stream) => stream.afterSequence)).toEqual([4, 9]);
});

it("does not trust its place over a new connection", async () => {
  await openRunning(windowOf(40, turn("b", "running", "Hel")));
  host.window = windowOf(3, turn("b", "running", "Hello"));
  transport = { hostId: "host", authenticatedFetch: vi.fn() };
  await render();
  expect(streams.map((stream) => stream.afterSequence)).toEqual([40, 3]);
  expect(shown()).toEqual(["b:Hello"]);
});

it("leaves the turn to the window reads on a computer without the feed", async () => {
  await openRunning(windowOf(undefined, turn("b", "running", "Hel")));
  expect(streams).toHaveLength(0);
  expect(latest).toMatchObject({ live: true, rereads: true });
});
