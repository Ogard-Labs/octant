// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recentThreadTestSession } from "./recentThreadViews.test-support";
import { createSelectedThreadGuard } from "./selectedThreadGuard";
import { useFolderThread, WORK_METADATA_REFRESH_INTERVAL_MS } from "./useFolderThread";

const runtimeMocks = vi.hoisted(() => ({
  loadMobileFolderThread: vi.fn(),
  loadMobileFolderTurns: vi.fn(),
}));

vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  loadMobileFolderThread: runtimeMocks.loadMobileFolderThread,
  loadMobileFolderTurns: runtimeMocks.loadMobileFolderTurns,
}));

vi.mock("./useThreadAttachments", () => ({
  useThreadAttachments: () => ({
    pending: [],
    attach: vi.fn(),
    pasteImage: vi.fn(),
    receiveStaged: vi.fn(),
    sent: vi.fn(),
  }),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const transport: MobileRemoteTransport = { hostId: "host", authenticatedFetch: vi.fn() };

function fakeThread(version: number, providerInstanceId: string) {
  return {
    id: "work-1",
    version,
    providerInstanceId,
  };
}

function fakeTurn(status: string, usageLimit?: { readonly message: string }) {
  return {
    turnId: "turn-1",
    status,
    ...(usageLimit === undefined ? {} : { failure: { usageLimit } }),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-02T08:00:00Z"));
  runtimeMocks.loadMobileFolderThread.mockReset();
  runtimeMocks.loadMobileFolderTurns.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

it("skips metadata reads during steady-state live polls but refreshes on turn transitions and cadence", async () => {
  const guard = createSelectedThreadGuard();
  guard.select("host:work-1");
  let latest: ReturnType<typeof useFolderThread> | undefined;

  function Harness() {
    latest = useFolderThread({
      transport,
      target: { identity: "host:work-1", hostId: "host", threadId: "work-1", mode: "work" },
      guard,
      ui: { setBusy: () => undefined, setError: () => undefined },
      gate: { allowProductMutations: true, message: "" },
      prompt: "",
      typedScope: "thread:host:work-1",
      setPrompt: () => undefined,
    });
    return null;
  }

  let threadSnapshot = fakeThread(1, "provider-a");
  let transcriptSnapshot = { hasEarlier: false, turns: [fakeTurn("running")] };
  runtimeMocks.loadMobileFolderThread.mockImplementation(async () => threadSnapshot);
  runtimeMocks.loadMobileFolderTurns.mockImplementation(async () => transcriptSnapshot);

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));

  // Initial full load fetches both metadata and transcript.
  await act(async () => latest?.refresh());
  expect(runtimeMocks.loadMobileFolderThread).toHaveBeenCalledTimes(1);
  expect(runtimeMocks.loadMobileFolderTurns).toHaveBeenCalledTimes(1);
  expect(latest?.thread?.version).toBe(1);

  // Steady-state 750ms poll skips metadata read.
  vi.advanceTimersByTime(750);
  await act(async () => latest?.refresh({ quiet: true, transcriptOnly: true }));
  expect(runtimeMocks.loadMobileFolderThread).toHaveBeenCalledTimes(1);
  expect(runtimeMocks.loadMobileFolderTurns).toHaveBeenCalledTimes(2);

  // When a turn hits a usage limit and the host hands off the thread, metadata refreshes immediately.
  threadSnapshot = fakeThread(2, "provider-b");
  transcriptSnapshot = {
    hasEarlier: false,
    turns: [fakeTurn("waiting", { message: "limit reached" })],
  };
  vi.advanceTimersByTime(750);
  await act(async () => latest?.refresh({ quiet: true, transcriptOnly: true }));
  expect(runtimeMocks.loadMobileFolderThread).toHaveBeenCalledTimes(2);
  expect(latest?.thread?.version).toBe(2);
  expect(latest?.thread?.providerInstanceId).toBe("provider-b");

  // While staying in the same waiting state past the cadence window, metadata refreshes again.
  threadSnapshot = fakeThread(3, "provider-c");
  vi.advanceTimersByTime(WORK_METADATA_REFRESH_INTERVAL_MS);
  await act(async () => latest?.refresh({ quiet: true, transcriptOnly: true }));
  expect(runtimeMocks.loadMobileFolderThread).toHaveBeenCalledTimes(3);
  expect(latest?.thread?.version).toBe(3);
  expect(latest?.thread?.providerInstanceId).toBe("provider-c");

  // When the turn settles, metadata refreshes immediately before polling stops.
  threadSnapshot = fakeThread(4, "provider-c");
  transcriptSnapshot = { hasEarlier: false, turns: [fakeTurn("completed")] };
  vi.advanceTimersByTime(750);
  await act(async () => latest?.refresh({ quiet: true, transcriptOnly: true }));
  expect(runtimeMocks.loadMobileFolderThread).toHaveBeenCalledTimes(4);
  expect(latest?.thread?.version).toBe(4);
  expect(latest?.live).toBe(false);

  act(() => root.unmount());
});

it("is live at a usage limit only while the newest turn is the one it stopped", async () => {
  const guard = createSelectedThreadGuard();
  guard.select("host:work-1");
  let latest: ReturnType<typeof useFolderThread> | undefined;

  function Harness() {
    latest = useFolderThread({
      transport,
      target: { identity: "host:work-1", hostId: "host", threadId: "work-1", mode: "work" },
      guard,
      ui: { setBusy: () => undefined, setError: () => undefined },
      gate: { allowProductMutations: true, message: "" },
      prompt: "",
      typedScope: "thread:host:work-1",
      setPrompt: () => undefined,
    });
    return null;
  }

  const stopped = { ...fakeTurn("waiting", { message: "limit reached" }), requestId: "req-1" };
  let turns: ReadonlyArray<object> = [stopped];
  runtimeMocks.loadMobileFolderThread.mockImplementation(async () => fakeThread(1, "provider-a"));
  runtimeMocks.loadMobileFolderTurns.mockImplementation(async () => ({ hasEarlier: false, turns }));

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await act(async () => latest?.refresh());
  expect(latest?.live).toBe(true);

  // The message went through when it was sent again. The stop keeps its status.
  turns = [stopped, { ...fakeTurn("completed"), turnId: "turn-2", requestId: "req-2" }];
  await act(async () => latest?.refresh());
  expect(latest?.live).toBe(false);

  act(() => root.unmount());
});

it("draws earlier folder turns on reopening before the computer answers and keeps them on refresh", async () => {
  const recent = recentThreadTestSession();
  const guard = createSelectedThreadGuard();
  guard.select("host:work-1");
  let latest: ReturnType<typeof useFolderThread> | undefined;

  function Harness() {
    latest = useFolderThread({
      transport,
      target: { identity: "host:work-1", hostId: "host", threadId: "work-1", mode: "work" },
      guard,
      recent,
      ui: { setBusy: () => undefined, setError: () => undefined },
      gate: { allowProductMutations: true, message: "" },
      prompt: "",
      typedScope: "thread:host:work-1",
      setPrompt: () => undefined,
    });
    return null;
  }

  const turn = (id: string) => ({ ...fakeTurn("completed"), turnId: id, requestId: `req-${id}` });
  runtimeMocks.loadMobileFolderThread.mockResolvedValue(fakeThread(1, "provider-a"));
  runtimeMocks.loadMobileFolderTurns.mockImplementation(
    async (_transport: unknown, _threadId: string, options?: { readonly before?: string }) =>
      options?.before === undefined
        ? { hasEarlier: true, turns: [turn("c"), turn("d")] }
        : { hasEarlier: false, turns: [turn("a"), turn("b")] },
  );

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await act(async () => latest?.refresh());
  expect(latest?.hasEarlier).toBe(true);

  await act(async () => latest?.loadEarlier());

  expect(runtimeMocks.loadMobileFolderTurns).toHaveBeenLastCalledWith(transport, "work-1", {
    before: "req-c",
  });
  expect(latest?.turns?.map((entry) => String(entry.turnId))).toEqual(["a", "b", "c", "d"]);
  expect(latest?.hasEarlier).toBe(false);

  act(() => root.unmount());
  const reopened = createRoot(document.createElement("div"));
  await act(async () => reopened.render(createElement(Harness)));
  try {
    expect(latest?.fromMemory).toBe(true);
    expect(latest?.thread?.version).toBe(1);
    expect(latest?.turns?.map((entry) => String(entry.turnId))).toEqual(["a", "b", "c", "d"]);
    expect(latest?.hasEarlier).toBe(false);
    await act(async () => latest?.refresh({ quiet: true }));
    expect(latest?.fromMemory).toBe(false);
    expect(latest?.turns?.map((entry) => String(entry.turnId))).toEqual(["a", "b", "c", "d"]);
  } finally {
    act(() => reopened.unmount());
  }
});

it("pages earlier until a search hit's turn older than the newest window is on the phone", async () => {
  const guard = createSelectedThreadGuard();
  guard.select("host:work-1");
  let latest: ReturnType<typeof useFolderThread> | undefined;

  function Harness() {
    latest = useFolderThread(
      {
        transport,
        target: { identity: "host:work-1", hostId: "host", threadId: "work-1", mode: "work" },
        guard,
        ui: { setBusy: () => undefined, setError: () => undefined },
        gate: { allowProductMutations: true, message: "" },
        prompt: "",
        typedScope: "thread:host:work-1",
        setPrompt: () => undefined,
      },
      "a",
    );
    return null;
  }

  const turn = (id: string) => ({ ...fakeTurn("completed"), turnId: id, requestId: `req-${id}` });
  runtimeMocks.loadMobileFolderThread.mockResolvedValue(fakeThread(1, "provider-a"));
  runtimeMocks.loadMobileFolderTurns.mockImplementation(
    async (_transport: unknown, _threadId: string, options?: { readonly before?: string }) =>
      options?.before === undefined
        ? { hasEarlier: true, turns: [turn("e"), turn("f")] }
        : options.before === "req-e"
          ? { hasEarlier: true, turns: [turn("c"), turn("d")] }
          : { hasEarlier: true, turns: [turn("a"), turn("b")] },
  );

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await act(async () => latest?.refresh());
  await act(async () => vi.runAllTimersAsync());

  expect(latest?.turns?.map((entry) => String(entry.turnId))).toEqual([
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
  ]);
  // The page holding the hit is the last one read, though earlier turns remain.
  expect(runtimeMocks.loadMobileFolderTurns).toHaveBeenCalledTimes(3);
  expect(latest?.hasEarlier).toBe(true);

  act(() => root.unmount());
});

it("stops paging toward a search hit when an earlier page brings no turns", async () => {
  const guard = createSelectedThreadGuard();
  guard.select("host:work-1");
  let latest: ReturnType<typeof useFolderThread> | undefined;

  function Harness() {
    latest = useFolderThread(
      {
        transport,
        target: { identity: "host:work-1", hostId: "host", threadId: "work-1", mode: "work" },
        guard,
        ui: { setBusy: () => undefined, setError: () => undefined },
        gate: { allowProductMutations: true, message: "" },
        prompt: "",
        typedScope: "thread:host:work-1",
        setPrompt: () => undefined,
      },
      "a",
    );
    return null;
  }

  const turn = (id: string) => ({ ...fakeTurn("completed"), turnId: id, requestId: `req-${id}` });
  runtimeMocks.loadMobileFolderThread.mockResolvedValue(fakeThread(1, "provider-a"));
  // A host that answers an empty earlier page while still saying earlier turns exist.
  runtimeMocks.loadMobileFolderTurns.mockImplementation(
    async (_transport: unknown, _threadId: string, options?: { readonly before?: string }) =>
      options?.before === undefined
        ? { hasEarlier: true, turns: [turn("e"), turn("f")] }
        : { hasEarlier: true, turns: [] },
  );

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await act(async () => latest?.refresh());
  await act(async () => vi.runAllTimersAsync());

  expect(runtimeMocks.loadMobileFolderTurns).toHaveBeenCalledTimes(2);
  expect(latest?.turns?.map((entry) => String(entry.turnId))).toEqual(["e", "f"]);

  act(() => root.unmount());
});

it("keeps what a newer read showed when one that went silent lands after it", async () => {
  const guard = createSelectedThreadGuard();
  guard.select("host:work-1");
  let latest: ReturnType<typeof useFolderThread> | undefined;

  function Harness() {
    latest = useFolderThread({
      transport,
      target: { identity: "host:work-1", hostId: "host", threadId: "work-1", mode: "work" },
      guard,
      ui: { setBusy: () => undefined, setError: () => undefined },
      gate: { allowProductMutations: true, message: "" },
      prompt: "",
      typedScope: "thread:host:work-1",
      setPrompt: () => undefined,
    });
    return null;
  }

  const silent = Promise.withResolvers<unknown>();
  const transcript = (status: string) => ({ hasEarlier: false, turns: [fakeTurn(status)] });
  runtimeMocks.loadMobileFolderThread.mockResolvedValue(fakeThread(1, "provider-a"));
  runtimeMocks.loadMobileFolderTurns
    .mockResolvedValueOnce(transcript("running"))
    .mockReturnValueOnce(silent.promise)
    .mockResolvedValue(transcript("completed"));

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await act(async () => latest?.refresh());
  let lost: Promise<unknown> | undefined;
  await act(async () => {
    lost = latest?.refresh({ quiet: true, transcriptOnly: true });
  });
  await act(async () => latest?.refresh({ quiet: true, transcriptOnly: true }));
  expect(latest?.live).toBe(false);

  await act(async () => {
    silent.resolve(transcript("running"));
    await lost;
  });
  expect(latest?.live).toBe(false);

  act(() => root.unmount());
});
