// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { expect, it, vi } from "vitest";
import { recentThreadTestSession } from "./recentThreadViews.test-support";
import { createSelectedThreadGuard } from "./selectedThreadGuard";
import type { RefreshOptions } from "./threadTypes";
import { useCodeThread } from "./useCodeThread";

const asked = vi.hoisted(() => ({
  reads: [] as Array<{ readonly anchor: string | undefined; readonly focus: string | undefined }>,
  records: 0,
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
  follows: [] as Array<{ readonly operationId: string; readonly cursor: number }>,
  followAnswers: [] as Array<unknown>,
  earlierReads: [] as Array<unknown>,
  earlierPage: undefined as undefined | Record<string, unknown>,
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  loadMobileCodeConversation: async (_transport: unknown, _threadId: string, options: unknown) => {
    asked.earlierReads.push(options);
    return asked.earlierPage;
  },
  followMobileCodeOperation: async (
    _transport: unknown,
    _threadId: string,
    operationId: string,
    cursor: number,
    signal: AbortSignal,
  ) => {
    asked.follows.push({ operationId, cursor });
    const answer = asked.followAnswers.shift();
    if (answer !== undefined) return answer;
    // Nothing new: park until the follow is stopped, as a host with nothing to say waits.
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    return { status: "frames", frames: [], cursor };
  },
  loadMobileCodeThreadView: async () => {
    asked.records += 1;
    return {
      thread: { id: "t1", executionPolicy: undefined, providerInstanceId: "p", modelId: "m" },
      checkout: { kind: "plain-folder" },
    };
  },
}));
vi.mock("./codeConversationPage", async () => ({
  isCodeTurnUnderWay: (
    await vi.importActual<typeof import("./codeConversationPage")>("./codeConversationPage")
  ).isCodeTurnUnderWay,
  loadCodeConversationPage: async (
    _transport: unknown,
    _threadId: string,
    anchor: string | undefined,
    focus: string | undefined,
    knownText?: ReadonlyMap<string, string>,
  ) => {
    if (asked.failing) throw new Error("offline");
    asked.reads.push({ anchor, focus });
    asked.knownText.push(knownText);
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
  rereadsCodeThread: () => false,
}));
vi.mock("./useThreadAttachments", () => ({
  useThreadAttachments: () => ({ pending: [], sent: () => undefined }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const guard = createSelectedThreadGuard();
const transport: MobileRemoteTransport = { hostId: "host", authenticatedFetch: vi.fn() };
let refresh: ((options?: RefreshOptions) => Promise<unknown>) | undefined;
let latest: ReturnType<typeof useCodeThread> | undefined;

function Harness(props: {
  readonly focus: string | undefined;
  readonly recent?: ReturnType<typeof recentThreadTestSession>;
  readonly focusNonce?: number | undefined;
}) {
  const code = useCodeThread(
    {
      transport,
      target: { identity: "host:t1", hostId: "host", threadId: "t1", mode: "code" },
      guard,
      recent: props.recent,
      ui: { setBusy: () => undefined, setError: () => undefined },
      gate: { allowProductMutations: true, message: "" },
      prompt: "",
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

it("grows a running reply from operation frames without reading the conversation window again", async () => {
  guard.select("host:t1");
  asked.reads.length = 0;
  asked.follows.length = 0;
  asked.followAnswers.length = 0;
  asked.page = { turns: [runningTurn("Hel")], hasEarlier: false, hasLater: false };
  asked.followAnswers.push({
    status: "frames",
    frames: [providerContentFrame(1, "Hello wor")],
    cursor: 1,
  });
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
      asked.followAnswers.push({ status: "frames", frames: [], cursor: 0 });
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
