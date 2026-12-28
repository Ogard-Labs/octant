// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, expect, it, vi } from "vitest";
import { recentThreadTestSession } from "./recentThreadViews.test-support";
import { createSelectedThreadGuard } from "./selectedThreadGuard";
import type { RefreshOptions } from "./threadTypes";
import { useCheckoutThread } from "./useCheckoutThread";

const asked = vi.hoisted(() => ({
  reads: [] as Array<{ readonly anchor: string | undefined; readonly focus: string | undefined }>,
  records: 0,
  acceptedState: "running",
  turns: [] as ReadonlyArray<Record<string, unknown>>,
  failing: false,
  knownText: [] as Array<ReadonlyMap<string, string> | undefined>,
  // What the next page read answers instead of `turns`, with its bounds.
  page: undefined as
    | undefined
    | {
        readonly turns: ReadonlyArray<Record<string, unknown>>;
        readonly hasEarlier: boolean;
        readonly hasLater: boolean;
      },
  // While set, page reads wait here until the test answers them, in any order.
  waitingPages: undefined as
    | undefined
    | Array<{
        readonly answer: (turns: ReadonlyArray<Record<string, unknown>>) => void;
        readonly fail: () => void;
      }>,
  follows: [] as Array<{ readonly operationId: string; readonly cursor: number }>,
  // What each follow is answered with; one with frames hands them over and closes.
  followAnswers: [] as Array<{
    readonly status: string;
    readonly frames?: ReadonlyArray<unknown>;
    // Frames that arrive right after those.
    readonly next?: ReadonlyArray<unknown>;
    // Set for a computer that keeps the answer open after its frames.
    readonly open?: boolean;
  }>,
  earlierReads: [] as Array<unknown>,
  earlierPage: undefined as undefined | Record<string, unknown>,
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  loadMobileCheckoutConversation: async (
    _transport: unknown,
    _threadId: string,
    options: unknown,
  ) => {
    asked.earlierReads.push(options);
    return asked.earlierPage;
  },
  sendMobileCheckoutTurn: async () => ({ operationId: "op-running", state: asked.acceptedState }),
  followMobileCodeOperation: async (input: {
    readonly operationId: string;
    readonly afterCursor: number;
    readonly onFrames: (frames: ReadonlyArray<unknown>) => void;
    readonly onHeard: () => void;
    readonly signal: AbortSignal;
  }) => {
    asked.follows.push({ operationId: input.operationId, cursor: input.afterCursor });
    const answer = asked.followAnswers.shift();
    input.onHeard();
    if (answer?.frames !== undefined && answer.frames.length > 0) input.onFrames(answer.frames);
    if (answer?.next !== undefined) input.onFrames(answer.next);
    if (answer !== undefined && answer.open !== true) return { status: answer.status };
    // Nothing new: park until the follow is stopped, as a host with nothing to say waits.
    await new Promise<void>((resolve) => input.signal.addEventListener("abort", () => resolve()));
    return { status: "closed" };
  },
  loadMobileCheckoutThreadView: async () => {
    asked.records += 1;
    return {
      thread: { id: "t1", executionPolicy: undefined, providerInstanceId: "p", modelId: "m" },
      checkout: { kind: "plain-folder" },
    };
  },
}));
vi.mock("./checkoutConversationPage", async () => ({
  isCheckoutTurnUnderWay: (
    await vi.importActual<typeof import("./checkoutConversationPage")>("./checkoutConversationPage")
  ).isCheckoutTurnUnderWay,
  loadCheckoutConversationPage: async (
    _transport: unknown,
    _threadId: string,
    anchor: string | undefined,
    focus: string | undefined,
    knownText?: ReadonlyMap<string, string>,
  ) => {
    if (asked.failing) throw new Error("offline");
    asked.reads.push({ anchor, focus });
    asked.knownText.push(knownText);
    const waitingPages = asked.waitingPages;
    if (waitingPages !== undefined) {
      return new Promise((resolve, reject) => {
        waitingPages.push({
          fail: () => reject(new Error("offline")),
          answer: (turns) =>
            resolve({
              loaded: { turns, hasEarlier: false, hasLater: false, text: new Map() },
              anchoredAt: undefined,
            }),
        });
      });
    }
    // A hit's page is an older one, anchored on that hit.
    if (asked.page !== undefined) {
      return {
        loaded: { ...asked.page, text: new Map([["kept", "text"]]) },
        anchoredAt: asked.page.hasLater ? (focus ?? anchor) : undefined,
      };
    }
    return {
      loaded: { turns: asked.turns, text: new Map([["kept", "text"]]) },
      anchoredAt: focus,
    };
  },
  looksForTurnStartedElsewhere: () => false,
  refreshesForNewestTurn: () => false,
  rereadsCheckoutThread: () => false,
}));
vi.mock("./useThreadAttachments", () => ({
  useThreadAttachments: () => ({ pending: [], sent: () => undefined }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => {
  asked.acceptedState = "running";
  asked.waitingPages = undefined;
  asked.page = undefined;
  asked.failing = false;
});

const guard = createSelectedThreadGuard();
const transport: MobileRemoteTransport = { hostId: "host", authenticatedFetch: vi.fn() };
const setLoadError = vi.fn<(message: string | undefined) => void>();
const ui = { setBusy: () => undefined, setError: () => undefined, setLoadError };
let refresh: ((options?: RefreshOptions) => Promise<unknown>) | undefined;
let latest: ReturnType<typeof useCheckoutThread> | undefined;

function Harness(props: {
  readonly focus: string | undefined;
  readonly recent?: ReturnType<typeof recentThreadTestSession>;
  readonly focusNonce?: number | undefined;
  readonly shown?: boolean;
}) {
  const code = useCheckoutThread(
    {
      transport,
      target: { identity: "host:t1", hostId: "host", threadId: "t1", mode: "code" },
      guard,
      recent: props.recent,
      ...(props.shown === undefined ? {} : { shown: props.shown }),
      ui,
      gate: { allowProductMutations: true, message: "" },
      prompt: " Go ",
      typedScope: "thread:host:t1",
      setPrompt: () => undefined,
    },
    props.focus,
    props.focusNonce,
  );
  refresh = (options) => code.refresh(options);
  latest = code;
  return null;
}

it("loads a second search hit's page, reloads the same hit when tapped again, and loads newest when its row is opened", async () => {
  guard.select("host:t1");
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness, { focus: "turn-a", focusNonce: 1 })));
  await act(async () => refresh?.());
  expect(latest?.checkoutKind).toBe("plain-folder");
  // Read again while on the first hit's older page: it stays there.
  await act(async () => refresh?.());
  await act(async () => root.render(createElement(Harness, { focus: "turn-b", focusNonce: 2 })));
  await act(async () => root.render(createElement(Harness, { focus: undefined, focusNonce: 3 })));
  await act(async () => root.render(createElement(Harness, { focus: "turn-b", focusNonce: 4 })));
  expect(asked.reads).toEqual([
    { anchor: undefined, focus: "turn-a" },
    { anchor: "turn-a", focus: undefined },
    { anchor: undefined, focus: "turn-b" },
    { anchor: undefined, focus: undefined },
    { anchor: undefined, focus: "turn-b" },
  ]);
  act(() => root.unmount());
});

it("re-reads the thread's record only when a turn changes state or six seconds pass, and the conversation on every tick", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    guard.select("host:t1");
    asked.reads.length = 0;
    asked.records = 0;
    asked.turns = [
      { operationId: "a", status: "incomplete", updatedAt: "1", reply: "", steps: [] },
    ];
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Harness, { focus: undefined })));
    await act(async () => refresh?.());
    expect(asked.records).toBe(1);

    const tick = () => act(async () => refresh?.({ quiet: true, transcriptOnly: true }));
    await tick();
    await tick();
    expect(asked.reads.length).toBe(3);
    expect(asked.records).toBe(1);

    asked.turns = [{ operationId: "a", status: "completed", updatedAt: "2", reply: "", steps: [] }];
    await tick();
    expect(asked.records).toBe(2);

    vi.setSystemTime(Date.now() + 6_001);
    await tick();
    expect(asked.records).toBe(3);
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it("reports whether a live read found the thread changed, unchanged or unreachable, and hands the text it holds to the next read", async () => {
  guard.select("host:t1");
  asked.failing = false;
  asked.knownText.length = 0;
  asked.turns = [{ operationId: "a", status: "incomplete", updatedAt: "1", reply: "", steps: [] }];
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness, { focus: undefined })));
  const outcomes: Array<unknown> = [];
  const tick = async () => {
    await act(async () => {
      outcomes.push(await refresh?.({ quiet: true, transcriptOnly: true }));
    });
  };
  await tick();
  await tick();
  asked.turns = [
    { operationId: "a", status: "incomplete", updatedAt: "2", reply: "more", steps: [] },
  ];
  await tick();
  asked.failing = true;
  await tick();
  asked.failing = false;
  expect(outcomes).toEqual(["changed", "unchanged", "changed", "failed"]);
  expect(asked.knownText.at(-1)?.get("kept")).toBe("text");
  act(() => root.unmount());
});

function runningTurn(reply: string) {
  return {
    operationId: "op-running",
    status: "incomplete",
    updatedAt: "1",
    prompt: "Go",
    reply,
    steps: [],
  };
}

const providerContentFrame = (cursor: number, text: string) => ({
  threadId: "t1",
  operationId: "op-running",
  cursor,
  occurredAt: "2026-12-14T08:00:00.000Z",
  event: { kind: "provider-content", channel: "message" },
  displayText: text,
});

it.each(["missing", "failed", "shorter"])(
  "shows words before a %s follow-up read and reconciles the turn once",
  async (snapshot) => {
    guard.select("host:t1");
    asked.follows.length = 0;
    asked.followAnswers.length = 0;
    asked.page = { turns: [], hasEarlier: false, hasLater: false };
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Harness, { focus: undefined })));
    await act(async () => refresh?.());
    const waiting: NonNullable<typeof asked.waitingPages> = [];
    asked.waitingPages = waiting;
    asked.followAnswers.push({
      status: "closed",
      frames: [providerContentFrame(1, "Hello")],
      open: true,
    });
    try {
      await act(async () => {
        expect(await latest?.sendFollowUp()).toBe("done");
      });
      expect(waiting).toHaveLength(1);
      expect(asked.follows).toEqual([{ operationId: "op-running", cursor: 0 }]);
      expect(latest?.turns).toMatchObject([{ prompt: "Go", reply: "Hello" }]);
      await act(async () => {
        if (snapshot === "failed") waiting[0]?.fail();
        else waiting[0]?.answer(snapshot === "missing" ? [] : [runningTurn("Hel")]);
      });
      expect(latest?.turns).toMatchObject([{ reply: "Hello" }]);
      await act(async () => {
        const read = refresh?.({ quiet: true });
        waiting[1]?.answer([
          { ...runningTurn("Hello!"), status: "completed", startedAt: "host-time" },
        ]);
        await read;
      });
      expect(latest?.turns).toMatchObject([
        { reply: "Hello!", status: "completed", startedAt: "host-time" },
      ]);
      expect(asked.follows).toHaveLength(1);
      expect(latest?.live).toBe(false);
    } finally {
      act(() => root.unmount());
    }
  },
);

it("does not follow an already completed response or append a turn to a detached search page", async () => {
  guard.select("host:t1");
  asked.follows.length = 0;
  asked.followAnswers.length = 0;
  asked.page = {
    turns: [{ ...runningTurn("Old"), operationId: "old", status: "completed" }],
    hasEarlier: false,
    hasLater: true,
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness, { focus: "old" })));
  await act(async () => refresh?.());
  const waiting: NonNullable<typeof asked.waitingPages> = [];
  asked.waitingPages = waiting;
  asked.acceptedState = "completed";
  await act(async () => {
    await latest?.sendFollowUp();
  });
  expect(asked.follows).toEqual([]);
  await act(async () => {
    waiting[0]?.fail();
  });
  asked.acceptedState = "running";
  await act(async () => {
    await latest?.sendFollowUp();
  });
  expect(latest?.conversation).toMatchObject({
    hasEarlier: true,
    hasLater: false,
    turns: [{ operationId: "op-running" }],
  });
  await act(async () => {
    waiting[1]?.answer([runningTurn("Here")]);
  });
  act(() => root.unmount());
});

it("grows a running reply from operation frames without reading the conversation window again", async () => {
  guard.select("host:t1");
  asked.reads.length = 0;
  asked.follows.length = 0;
  asked.followAnswers.length = 0;
  asked.page = { turns: [runningTurn("Hel")], hasEarlier: false, hasLater: false };
  asked.followAnswers.push({ status: "closed", frames: [providerContentFrame(1, "Hello wor")] });
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness, { focus: undefined })));
  await act(async () => refresh?.());
  expect(asked.reads.length).toBe(1);

  await vi.waitFor(() => expect(latest?.turns?.at(-1)?.reply).toBe("Hello wor"));

  expect(asked.reads.length).toBe(1);
  expect(asked.follows[0]).toEqual({ operationId: "op-running", cursor: 0 });
  // The frames stand in for the window reads of a running turn.
  expect(latest?.rereads).toBe(false);
  // The host calls a turn the agent works on "incomplete": it has Stop and a clock here.
  expect(latest?.live).toBe(true);
  expect(latest?.runningTurn?.operationId).toBe("op-running");
  act(() => root.unmount());
  asked.page = undefined;
});

const toolFrame = (cursor: number) => ({
  threadId: "t1",
  operationId: "op-running",
  cursor,
  occurredAt: "2026-12-14T08:00:00.000Z",
  event: { kind: "tool-activity" },
});

/** The open thread on a running turn, with every later page read answered by the test. */
async function openRunningTurn(reply: string, frames: typeof asked.followAnswers) {
  guard.select("host:t1");
  asked.reads.length = 0;
  asked.follows.length = 0;
  asked.followAnswers.length = 0;
  asked.page = { turns: [runningTurn(reply)], hasEarlier: false, hasLater: false };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness, { focus: undefined })));
  asked.followAnswers.push(...frames);
  const waiting: NonNullable<typeof asked.waitingPages> = [];
  await act(async () => {
    const opened = refresh?.();
    // The page of the open itself is answered at once; those after it wait.
    await Promise.resolve();
    asked.waitingPages = waiting;
    await opened;
  });
  return {
    waiting,
    show: (shown: boolean) =>
      act(async () => root.render(createElement(Harness, { focus: undefined, shown }))),
    close: () => act(() => root.unmount()),
  };
}

it("follows a turn that waited for the person from where it stopped, not from its first word", async () => {
  guard.select("host:t1");
  asked.reads.length = 0;
  asked.follows.length = 0;
  asked.followAnswers.length = 0;
  asked.page = { turns: [runningTurn("")], hasEarlier: false, hasLater: false };
  asked.followAnswers.push(
    { status: "closed", frames: [providerContentFrame(1, "Shall I? ")], open: true },
    { status: "closed", frames: [providerContentFrame(2, "Done.")], open: true },
  );
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness, { focus: undefined })));
  await act(async () => refresh?.());
  expect(latest?.turns?.at(-1)?.reply).toBe("Shall I? ");

  asked.page = {
    ...asked.page,
    turns: [{ ...runningTurn("Shall I? "), status: "waiting", updatedAt: "2" }],
  };
  await act(async () => refresh?.());
  asked.page = { ...asked.page, turns: [{ ...runningTurn("Shall I? "), updatedAt: "3" }] };
  await act(async () => refresh?.());

  expect(asked.follows).toEqual([
    { operationId: "op-running", cursor: 0 },
    { operationId: "op-running", cursor: 1 },
  ]);
  expect(latest?.turns?.at(-1)?.reply).toBe("Shall I? Done.");
  act(() => root.unmount());
  asked.page = undefined;
});

it("follows nothing while another screen covers it, and goes on from the same frame on return", async () => {
  const { close, show } = await openRunningTurn("", [
    { status: "closed", frames: [providerContentFrame(1, "Hello")], open: true },
    { status: "closed", frames: [providerContentFrame(2, " you")], open: true },
  ]);
  expect(latest?.turns?.at(-1)?.reply).toBe("Hello");
  await show(false);
  expect(asked.follows).toHaveLength(1);
  await show(true);
  expect(asked.follows.map(({ cursor }) => cursor)).toEqual([0, 1]);
  expect(latest?.turns?.at(-1)?.reply).toBe("Hello you");
  close();
});

it("shows words that had arrived but were not drawn yet when the screen was covered", async () => {
  const { close, show } = await openRunningTurn("", [
    {
      status: "closed",
      frames: [providerContentFrame(1, "Hello")],
      next: [providerContentFrame(2, " you")],
      open: true,
    },
  ]);
  expect(latest?.turns?.at(-1)?.reply).toBe("Hello");
  await show(false);
  await show(true);
  expect(asked.follows.map(({ cursor }) => cursor)).toEqual([0, 2]);
  expect(latest?.turns?.at(-1)?.reply).toBe("Hello you");
  close();
});

it("shows the whole streamed reply again after a failed read, though the next read cuts it short", async () => {
  const { close } = await openRunningTurn("", [
    { status: "closed", frames: [providerContentFrame(1, "First. Second.")], open: true },
  ]);
  expect(latest?.turns?.at(-1)?.reply).toBe("First. Second.");
  asked.waitingPages = undefined;
  asked.failing = true;
  await act(async () => refresh?.());
  expect(latest?.turns).toBeUndefined();
  asked.failing = false;
  // A window holds only the start of a long reply.
  asked.page = { turns: [runningTurn("First.")], hasEarlier: false, hasLater: false };
  await act(async () => refresh?.());
  expect(asked.follows.map(({ cursor }) => cursor)).toEqual([0, 1]);
  expect(latest?.turns?.at(-1)?.reply).toBe("First. Second.");
  close();
});

it("keeps the words a running reply already shows when a read that lacks them lands", async () => {
  const { waiting, close } = await openRunningTurn("First.", [
    { status: "closed", frames: [providerContentFrame(1, "First.")] },
    { status: "closed", frames: [toolFrame(2)] },
    { status: "closed", frames: [providerContentFrame(3, " Two more sentences.")] },
  ]);
  try {
    await vi.waitFor(() => expect(latest?.turns?.at(-1)?.reply).toBe("First. Two more sentences."));
    expect(waiting).toHaveLength(1);
    // The computer gives only a long reply's first parts and says so.
    await act(async () =>
      waiting[0]?.answer([
        { ...runningTurn("First."), updatedAt: "2", steps: [{}], replyTruncated: true },
      ]),
    );
    const turn = latest?.turns?.at(-1);
    expect(turn?.steps).toHaveLength(1);
    expect(turn?.reply).toBe("First. Two more sentences.");
    expect(turn).not.toHaveProperty("replyTruncated");

    // The ended turn is shown as the computer settled it.
    const settled = refresh?.({ quiet: true });
    await act(async () => {
      waiting[1]?.answer([{ ...runningTurn("First."), status: "completed", updatedAt: "3" }]);
      await settled;
    });
    expect(latest?.turns?.at(-1)?.reply).toBe("First.");
  } finally {
    close();
  }
});

it("keeps a running reply whole when a read lacks a part from its middle", async () => {
  const { waiting, close } = await openRunningTurn("One. ", [
    { status: "closed", frames: [providerContentFrame(1, "One. Two. Three.")] },
    { status: "closed", frames: [toolFrame(2)] },
  ]);
  try {
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await act(async () =>
      waiting[0]?.answer([
        { ...runningTurn("One. Three."), updatedAt: "2", steps: [{}], replyMissing: true },
      ]),
    );
    const turn = latest?.turns?.at(-1);
    expect(turn?.steps).toHaveLength(1);
    expect(turn?.reply).toBe("One. Two. Three.");
    expect(turn).not.toHaveProperty("replyMissing");
  } finally {
    close();
  }
});

it("keeps saying a jump to the latest turns failed when the page left behind lands after it", async () => {
  const { waiting, close } = await openRunningTurn("", []);
  try {
    const quiet = refresh?.({ quiet: true });
    expect(waiting).toHaveLength(1);
    asked.failing = true;
    await act(async () => latest?.jumpToLatest());
    expect(setLoadError).toHaveBeenLastCalledWith("Could not load the thread.");
    await act(async () => {
      waiting[0]?.answer([runningTurn("Left behind.")]);
      await quiet;
    });
    expect(latest?.turns).toBeUndefined();
    expect(setLoadError).toHaveBeenLastCalledWith("Could not load the thread.");
  } finally {
    close();
  }
});

it("reads a busy running turn one page at a time, with one more for what changed meanwhile", async () => {
  const { waiting, close } = await openRunningTurn(
    "",
    [1, 2, 3, 4].map((cursor) => ({ status: "closed", frames: [toolFrame(cursor)] })),
  );
  // Follows 1 to 4 each found a tool step; the fifth is parked.
  await vi.waitFor(() => expect(asked.follows).toHaveLength(5));
  expect(waiting).toHaveLength(1);
  await act(async () => waiting[0]?.answer([runningTurn("")]));
  expect(waiting).toHaveLength(2);

  void refresh?.({ quiet: true });
  close();
  await act(async () => waiting[1]?.answer([runningTurn("")]));
  // The screen is gone, so what waited behind the read is not read.
  expect(waiting).toHaveLength(2);
});

it("lets the person's own refresh pass a quiet read and say it failed, and drops an older read that lands last", async () => {
  const { waiting, close } = await openRunningTurn("", []);
  try {
    const quiet = refresh?.({ quiet: true });
    const own = refresh?.();
    expect(waiting).toHaveLength(2);
    await act(async () => {
      waiting[1]?.answer([{ ...runningTurn(""), updatedAt: "3", steps: [{}, {}] }]);
      await own;
    });
    expect(latest?.turns?.at(-1)?.steps).toHaveLength(2);
    await act(async () => {
      waiting[0]?.answer([{ ...runningTurn(""), updatedAt: "2", steps: [{}] }]);
      await quiet;
    });
    expect(latest?.turns?.at(-1)?.steps).toHaveLength(2);

    void refresh?.({ quiet: true });
    asked.failing = true;
    let outcome: unknown;
    await act(async () => {
      outcome = await refresh?.();
    });
    expect(outcome).toBe("failed");
  } finally {
    close();
  }
});

it("keeps what a newer read showed, and says nothing, when an older one fails after it", async () => {
  const { waiting, close } = await openRunningTurn("", []);
  try {
    setLoadError.mockClear();
    const own = refresh?.();
    const quiet = refresh?.({ quiet: true });
    await act(async () => {
      waiting[1]?.answer([runningTurn("Newer.")]);
      await quiet;
    });
    await act(async () => {
      waiting[0]?.fail();
      await own;
    });
    expect(latest?.turns?.at(-1)?.reply).toBe("Newer.");
    expect(setLoadError).not.toHaveBeenCalledWith("Could not load the thread.");
  } finally {
    close();
  }
});

it("keeps what a newer read showed when the read after a follow-up lands late, and asks for no text it holds", async () => {
  const { waiting, close } = await openRunningTurn("", []);
  try {
    const sent = latest?.sendFollowUp();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    expect(asked.knownText.at(-1)?.get("kept")).toBe("text");
    const quiet = refresh?.({ quiet: true });
    await act(async () => {
      waiting[1]?.answer([runningTurn("Newer.")]);
      await quiet;
    });
    await act(async () => {
      waiting[0]?.answer([runningTurn("")]);
      await sent;
    });
    expect(latest?.turns?.at(-1)?.reply).toBe("Newer.");
  } finally {
    close();
  }
});

it("asks the host for no more than the thread's record, one window and a few frame reads in a minute of an idle running turn", async () => {
  vi.useFakeTimers();
  try {
    guard.select("host:t1");
    asked.reads.length = 0;
    asked.follows.length = 0;
    asked.followAnswers.length = 0;
    asked.records = 0;
    asked.page = { turns: [runningTurn("Hel")], hasEarlier: false, hasLater: false };
    // A host with nothing new answers every frame read at once; the follow loop
    // alone decides how often it asks again.
    for (let answer = 0; answer < 40; answer += 1) {
      asked.followAnswers.push({ status: "closed" });
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Harness, { focus: undefined })));
    await act(async () => refresh?.());
    asked.records = 0;
    const windowReadsAtOpen = asked.reads.length;

    for (let second = 0; second < 60; second += 1) {
      await act(async () => vi.advanceTimersByTimeAsync(1_000));
    }

    // 750 ms doubling to a 10 s ceiling: reads at about 0, 1.5, 4.5, 10.5 s, then every 10 s.
    expect(asked.follows.length).toBeLessThanOrEqual(9);
    expect(asked.follows.length).toBeGreaterThanOrEqual(1);
    expect(asked.reads.length - windowReadsAtOpen).toBe(0);
    expect(asked.records).toBe(0);
    expect(vi.mocked(transport.authenticatedFetch)).not.toHaveBeenCalled();
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
    asked.page = undefined;
  }
});

it("reads the newest window again when the host cannot continue the operation replay", async () => {
  guard.select("host:t1");
  asked.reads.length = 0;
  asked.follows.length = 0;
  asked.followAnswers.length = 0;
  asked.page = { turns: [runningTurn("Hel")], hasEarlier: false, hasLater: false };
  asked.followAnswers.push({ status: "snapshot-required" });
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness, { focus: undefined })));
  await act(async () => refresh?.());

  await vi.waitFor(() => expect(asked.reads.length).toBe(2));
  act(() => root.unmount());
  asked.page = undefined;
});

it("shows the earlier turns above the newest without moving the reader, and offers none when the thread holds no more", async () => {
  guard.select("host:t1");
  asked.reads.length = 0;
  asked.followAnswers.length = 0;
  asked.earlierReads.length = 0;
  const done = (id: string) => ({
    operationId: id,
    status: "completed",
    updatedAt: "1",
    prompt: id,
    reply: id,
    steps: [],
  });
  asked.page = { turns: [done("c"), done("d")], hasEarlier: true, hasLater: false };
  asked.earlierPage = {
    turns: [done("a"), done("b")],
    hasEarlier: false,
    hasLater: true,
    text: new Map(),
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness, { focus: undefined })));
  await act(async () => refresh?.());
  expect(latest?.conversation?.hasEarlier).toBe(true);

  await act(async () => latest?.loadEarlier());

  expect(asked.earlierReads[0]).toMatchObject({ before: "c" });
  expect(latest?.turns?.map((turn) => turn.operationId)).toEqual(["a", "b", "c", "d"]);
  expect(latest?.conversation?.hasEarlier).toBe(false);

  // A later read of the newest page keeps the earlier turns, and the same turns stay the same objects.
  const before = latest?.turns;
  await act(async () => refresh?.({ quiet: true, transcriptOnly: true }));
  expect(latest?.turns?.map((turn) => turn.operationId)).toEqual(["a", "b", "c", "d"]);
  expect(latest?.turns?.[0]).toBe(before?.[0]);
  act(() => root.unmount());
  asked.page = undefined;
});

it("reopens Code with the earlier pages and asks for no text it already shows", async () => {
  guard.select("host:t1");
  const recent = recentThreadTestSession();
  const done = (operationId: string) => ({
    operationId,
    status: "completed",
    updatedAt: "1",
    reply: operationId,
    steps: [],
  });
  asked.page = { turns: [done("newest")], hasEarlier: true, hasLater: false };
  asked.earlierPage = {
    turns: [done("early")],
    hasEarlier: false,
    hasLater: true,
    text: new Map([["old", "earlier"]]),
  };
  const first = createRoot(document.createElement("div"));
  await act(async () => first.render(createElement(Harness, { focus: undefined, recent })));
  await act(async () => refresh?.());
  await act(async () => latest?.loadEarlier());
  act(() => first.unmount());

  const next = createRoot(document.createElement("div"));
  await act(async () => next.render(createElement(Harness, { focus: undefined, recent })));
  try {
    expect(latest?.fromMemory).toBe(true);
    expect(latest?.turns?.map((turn) => turn.operationId)).toEqual(["early", "newest"]);
    expect(latest?.checkoutKind).toBe("plain-folder");
    await act(async () => refresh?.({ quiet: true }));
    expect(asked.knownText.at(-1)).toEqual(
      new Map([
        ["old", "earlier"],
        ["kept", "text"],
      ]),
    );
    expect(latest?.fromMemory).toBe(false);
    expect(latest?.turns?.map((turn) => turn.operationId)).toEqual(["early", "newest"]);
  } finally {
    act(() => next.unmount());
    asked.page = undefined;
  }
});

it("keeps an anchored Code page with its earlier turns, but gives a new search hit priority", async () => {
  guard.select("host:t1");
  const recent = recentThreadTestSession();
  const done = (operationId: string) => ({
    operationId,
    status: "completed",
    updatedAt: "1",
    reply: operationId,
    steps: [],
  });
  asked.page = { turns: [done("hit")], hasEarlier: true, hasLater: true };
  asked.earlierPage = {
    turns: [done("early")],
    hasEarlier: false,
    hasLater: true,
    text: new Map(),
  };
  const open = async (focus?: string) => {
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Harness, { focus, recent })));
    await act(async () => refresh?.({ quiet: true }));
    return root;
  };
  const first = await open("hit");
  await act(async () => latest?.loadEarlier());
  act(() => first.unmount());
  const back = await open();
  try {
    expect(asked.reads.at(-1)).toEqual({ anchor: "hit", focus: undefined });
    expect(latest?.turns?.map((turn) => turn.operationId)).toEqual(["early", "hit"]);
    expect(latest?.conversation?.hasLater).toBe(true);
  } finally {
    act(() => back.unmount());
  }
  asked.page = { turns: [done("other")], hasEarlier: true, hasLater: true };
  const search = await open("other");
  try {
    expect(asked.reads.at(-1)).toEqual({ anchor: undefined, focus: "other" });
    expect(latest?.turns?.map((turn) => turn.operationId)).toEqual(["other"]);
  } finally {
    act(() => search.unmount());
    asked.page = undefined;
  }
});
