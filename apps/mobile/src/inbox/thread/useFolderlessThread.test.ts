// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { beforeEach, expect, it, vi } from "vitest";
import { recentThreadTestSession } from "./recentThreadViews.test-support";
import { createSelectedThreadGuard } from "./selectedThreadGuard";
import { useFolderlessThread } from "./useFolderlessThread";

interface FakeView {
  readonly thread: { readonly id: string };
  readonly turns: ReadonlyArray<{ readonly id: string }>;
  readonly lastSequence: number;
}
type Held = { readonly view: FakeView; readonly hasEarlier: boolean } | undefined;

const runtimeMocks = vi.hoisted(() => ({
  loadMobileFolderlessTail: vi.fn(),
  loadMobileEarlierFolderlessTurns: vi.fn(),
  runFolderlessEventLoop: vi.fn(),
  sendMobileFolderlessTurn: vi.fn(),
  retryMobileFolderlessTurn: vi.fn(),
  interruptMobileFolderlessTurn: vi.fn(),
  latestActiveFolderlessAttempt: vi.fn(),
  latestRetryableFolderlessAttempt: vi.fn(),
}));

vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  loadMobileFolderlessTail: runtimeMocks.loadMobileFolderlessTail,
  loadMobileEarlierFolderlessTurns: runtimeMocks.loadMobileEarlierFolderlessTurns,
  prependFolderlessPage: (current: FakeView, page: FakeView): FakeView => ({
    ...current,
    turns: [...page.turns, ...current.turns],
  }),
  sendMobileFolderlessTurn: runtimeMocks.sendMobileFolderlessTurn,
  retryMobileFolderlessTurn: runtimeMocks.retryMobileFolderlessTurn,
  interruptMobileFolderlessTurn: runtimeMocks.interruptMobileFolderlessTurn,
  latestActiveFolderlessAttempt: runtimeMocks.latestActiveFolderlessAttempt,
  latestRetryableFolderlessAttempt: runtimeMocks.latestRetryableFolderlessAttempt,
  latestUsageLimitedFolderlessAttempt: () => undefined,
}));

vi.mock("./folderlessEventLoop", () => ({
  runFolderlessEventLoop: runtimeMocks.runFolderlessEventLoop,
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

const setLoadError = vi.fn<(message: string | undefined) => void>();
const ui = { setBusy: () => undefined, setError: () => undefined, setLoadError };

const view = (...ids: ReadonlyArray<string>): FakeView => ({
  thread: { id: "chat-1" },
  turns: ids.map((id) => ({ id })),
  lastSequence: 1,
});

/**
 * The newest window joined onto what the phone holds when the window arrives,
 * as the client runtime joins it: earlier turns held stay above it. `held` is
 * read the way the runtime reads it, so a snapshot taken at the request's
 * start is what a stale join would use.
 */
function newestWindowJoinedOnto(newest: FakeView, newestHasEarlier: boolean) {
  return (held: Held | (() => Held)) => {
    const current = typeof held === "function" ? held() : held;
    if (current === undefined) return { view: newest, hasEarlier: newestHasEarlier };
    const newestIds = new Set(newest.turns.map((turn) => turn.id));
    return {
      view: {
        ...newest,
        turns: [...current.view.turns.filter((turn) => !newestIds.has(turn.id)), ...newest.turns],
      },
      hasEarlier: current.hasEarlier,
      windowed: true,
    };
  };
}

function render(
  focusTurnId?: string,
  modelOptions: Parameters<typeof useFolderlessThread>[0]["modelOptions"] = [],
  recent?: ReturnType<typeof recentThreadTestSession>,
) {
  const guard = createSelectedThreadGuard();
  const latest: { current: ReturnType<typeof useFolderlessThread> | undefined } = {
    current: undefined,
  };
  const seen = vi.fn();
  function Harness({ hostId }: { readonly hostId: string }) {
    const identity = `${hostId}:chat-1`;
    guard.select(identity);
    latest.current = useFolderlessThread({
      transport: hostId === transport.hostId ? transport : { ...transport, hostId },
      target: { identity, hostId, threadId: "chat-1", mode: "chat" },
      guard,
      recent,
      ui,
      gate: { allowProductMutations: true, message: "" },
      prompt: "Follow up",
      typedScope: "thread:host:chat-1",
      setPrompt: () => undefined,
      modelOptions,
      ...(focusTurnId === undefined ? {} : { focusTurnId }),
    });
    seen(hostId, latest.current.view);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  return {
    root,
    latest,
    seen,
    mount: (hostId = "host") => act(async () => root.render(createElement(Harness, { hostId }))),
  };
}

beforeEach(() => {
  runtimeMocks.latestActiveFolderlessAttempt.mockReset();
  runtimeMocks.latestRetryableFolderlessAttempt.mockReset();
  runtimeMocks.loadMobileFolderlessTail.mockReset();
  runtimeMocks.loadMobileEarlierFolderlessTurns.mockReset();
  runtimeMocks.runFolderlessEventLoop.mockReset();
  runtimeMocks.runFolderlessEventLoop.mockReturnValue(new Promise(() => undefined));
});

it("never renders another computer's Tools off page when two thread IDs match", async () => {
  const privateView = { ...view("first"), thread: { id: "chat-1", toolsOff: true } };
  runtimeMocks.loadMobileFolderlessTail.mockResolvedValue({ view: privateView, hasEarlier: false });
  const { root, latest, mount, seen } = render();
  try {
    await mount();
    await act(async () => latest.current?.refresh());
    expect(seen).toHaveBeenCalledWith("host", privateView);
    await mount("other");
    expect(seen).toHaveBeenCalledWith("other", undefined);
    expect(seen).not.toHaveBeenCalledWith("other", privateView);
  } finally {
    act(() => root.unmount());
  }
});

it("reads Tools off turns but refuses ordinary Chat commands and model changes", async () => {
  runtimeMocks.loadMobileFolderlessTail.mockResolvedValue({
    view: {
      ...view("first"),
      thread: { id: "chat-1", providerInstanceId: "p", modelId: "fixed", toolsOff: true },
    },
    hasEarlier: false,
  });
  runtimeMocks.latestActiveFolderlessAttempt.mockReturnValue({ id: "active", turnId: "second" });
  runtimeMocks.latestRetryableFolderlessAttempt.mockReturnValue({ id: "failed", turnId: "first" });
  const { root, latest, mount } = render();
  await mount();
  try {
    await act(async () => latest.current?.refresh());
    const chat = latest.current;
    if (!chat) throw new Error("The thread did not load.");
    expect(chat.view?.turns[0]?.id).toBe("first");
    await act(async () => {
      chat.setModelOptionId("q::other");
      await chat.send({ toolCatalogHandoff: true });
      await chat.retry();
      await chat.stop();
    });
    expect(latest.current?.modelOptionId).toBeUndefined();
    expect(runtimeMocks.sendMobileFolderlessTurn).not.toHaveBeenCalled();
    expect(runtimeMocks.retryMobileFolderlessTurn).not.toHaveBeenCalled();
    expect(runtimeMocks.interruptMobileFolderlessTurn).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

it("keeps a pending Chat pick distinct from the host's settings when its sheet returns", async () => {
  const options = ["first", "second"].map((id) => ({
    id: `p::${id}`,
    label: id,
    detail: "Home",
    driverKind: "codex",
    providerInstanceId: "p",
    modelId: id,
    attachmentModalities: [],
    settings: [
      {
        kind: "selection" as const,
        id: "effort",
        displayName: "Reasoning",
        values: ["low", "high"] as const,
      },
    ],
  }));
  runtimeMocks.loadMobileFolderlessTail.mockResolvedValue({
    view: {
      ...view(),
      thread: { id: "chat-1", providerInstanceId: "p", modelId: "first", version: 2 },
    },
    hasEarlier: false,
  });
  const { root, latest, mount } = render(undefined, options);
  await mount();
  await act(async () => {
    await latest.current?.refresh();
  });
  act(() =>
    latest.current?.restoreModelChoice({
      selectedId: "p::second",
      values: { effort: "low", obsolete: "yes" },
    }),
  );
  expect(latest.current?.modelOptionId).toBe("p::second");
  expect(latest.current?.modelOptionValues).toEqual({ effort: "low" });
  expect(latest.current?.choiceWaits).toBe(true);
  act(() => root.unmount());
});

it("ends the event loop's wait when a reply starts, and only then", async () => {
  runtimeMocks.loadMobileFolderlessTail.mockResolvedValue({
    view: view("first"),
    hasEarlier: false,
  });
  const { root, latest, mount } = render();
  await mount();
  const read = () => act(async () => void (await latest.current?.refresh()));
  await read();
  const loop = runtimeMocks.runFolderlessEventLoop.mock.lastCall?.[0] as {
    readonly onRest: (wake: () => void) => () => void;
  };
  const wake = vi.fn();
  const over = loop.onRest(wake);
  await read();
  expect(wake).not.toHaveBeenCalled();
  // One parked at a usage limit writes nothing until its reset.
  runtimeMocks.latestActiveFolderlessAttempt.mockReturnValue({
    id: "a",
    outcome: "waiting",
    usageLimit: {},
  });
  await read();
  expect(wake).not.toHaveBeenCalled();
  runtimeMocks.latestActiveFolderlessAttempt.mockReturnValue({ id: "a", outcome: "queued" });
  await read();
  await read();
  expect(wake).toHaveBeenCalledTimes(1);
  over();
  runtimeMocks.latestActiveFolderlessAttempt.mockReturnValue({ id: "b", outcome: "queued" });
  await read();
  expect(wake).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});

it("pages earlier until a search hit's turn older than the newest window is on the phone", async () => {
  const join = newestWindowJoinedOnto(view("e", "f"), true);
  runtimeMocks.loadMobileFolderlessTail.mockImplementation(
    async (_transport: unknown, _threadId: string, held: Held | (() => Held)) => join(held),
  );
  runtimeMocks.loadMobileEarlierFolderlessTurns.mockImplementation(
    async (_transport: unknown, _threadId: string, before: string) =>
      before === "e"
        ? { page: view("c", "d"), hasEarlier: true }
        : { page: view("a", "b"), hasEarlier: true },
  );
  const { root, latest, mount } = render("a");
  await mount();

  await act(async () => latest.current?.refresh());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(latest.current?.view?.turns.map((turn) => turn.id)).toEqual([
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
  ]);
  expect(runtimeMocks.loadMobileEarlierFolderlessTurns).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});

it("stops paging toward a search hit when an earlier page brings no turns", async () => {
  const join = newestWindowJoinedOnto(view("e", "f"), true);
  runtimeMocks.loadMobileFolderlessTail.mockImplementation(
    async (_transport: unknown, _threadId: string, held: Held | (() => Held)) => join(held),
  );
  // A host that answers an empty earlier page while still saying earlier turns exist.
  runtimeMocks.loadMobileEarlierFolderlessTurns.mockImplementation(async () => ({
    page: view(),
    hasEarlier: true,
  }));
  const { root, latest, mount } = render("a");
  await mount();

  await act(async () => latest.current?.refresh());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(runtimeMocks.loadMobileEarlierFolderlessTurns).toHaveBeenCalledTimes(1);
  expect(latest.current?.view?.turns.map((turn) => turn.id)).toEqual(["e", "f"]);
  act(() => root.unmount());
});

it("keeps a page loaded with Load earlier while a newest-window read from the stream was in flight", async () => {
  runtimeMocks.loadMobileFolderlessTail.mockImplementationOnce(async () => ({
    view: view("c", "d"),
    hasEarlier: true,
    windowed: true,
  }));
  runtimeMocks.loadMobileEarlierFolderlessTurns.mockResolvedValue({
    page: view("a", "b"),
    hasEarlier: false,
  });
  const { root, latest, mount } = render();
  await mount();
  await act(async () => latest.current?.refresh());
  const loop = runtimeMocks.runFolderlessEventLoop.mock.calls.at(-1)?.[0] as
    | { readonly reread: () => Promise<FakeView> }
    | undefined;
  if (loop === undefined) throw new Error("The event loop did not start.");
  setLoadError.mockClear();

  // The stream asks for the newest window; it answers only after Load earlier lands.
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const join = newestWindowJoinedOnto(view("c", "d", "e"), true);
  runtimeMocks.loadMobileFolderlessTail.mockImplementationOnce(
    async (_transport: unknown, _threadId: string, held: Held | (() => Held)) => {
      await answered;
      return join(held);
    },
  );
  let reread: Promise<FakeView> | undefined;
  await act(async () => {
    reread = loop.reread();
  });
  await act(async () => latest.current?.loadEarlier());
  expect(latest.current?.hasEarlier).toBe(false);
  expect(setLoadError).not.toHaveBeenCalled();
  answer();
  const next = await act(async () => reread);

  // The stream's read is a good one, so what an earlier failed read said goes.
  expect(setLoadError).toHaveBeenCalledExactlyOnceWith(undefined);
  expect(next?.turns.map((turn) => turn.id)).toEqual(["a", "b", "c", "d", "e"]);
  expect(latest.current?.hasEarlier).toBe(false);
  act(() => root.unmount());
});

it("keeps words its stream brought when an older window lands after them", async () => {
  runtimeMocks.loadMobileFolderlessTail.mockResolvedValueOnce({
    view: view("a"),
    hasEarlier: false,
  });
  const { latest, mount, root } = render();
  await mount();
  await act(async () => void (await latest.current?.refresh()));
  let answer: (tail: unknown) => void = () => undefined;
  runtimeMocks.loadMobileFolderlessTail.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  let refreshed: Promise<unknown> | undefined;
  await act(async () => {
    refreshed = latest.current?.refresh({ quiet: true });
  });
  const loop = runtimeMocks.runFolderlessEventLoop.mock.lastCall?.[0] as {
    readonly onView: (next: unknown) => void;
  };
  await act(async () => loop.onView({ ...view("a", "b"), lastSequence: 5 }));

  await act(async () => {
    answer({ view: { ...view("a"), lastSequence: 4 }, hasEarlier: false });
    await refreshed;
  });
  expect(latest.current?.view).toMatchObject({
    lastSequence: 5,
    turns: [{ id: "a" }, { id: "b" }],
  });

  // One that holds them, and more, is shown.
  runtimeMocks.loadMobileFolderlessTail.mockResolvedValueOnce({
    view: { ...view("a", "b", "c"), lastSequence: 6 },
    hasEarlier: false,
  });
  await act(async () => void (await latest.current?.refresh({ quiet: true })));
  expect(latest.current?.view?.lastSequence).toBe(6);
  await act(async () => root.unmount());
});

it("draws the last folderless turns immediately and waits for a fresh answer before following", async () => {
  const recent = recentThreadTestSession();
  const first = render(undefined, [], recent);
  runtimeMocks.loadMobileFolderlessTail.mockResolvedValue({ view: view("a"), hasEarlier: true });
  await first.mount();
  await act(async () => first.latest.current?.refresh());
  act(() => first.root.unmount());
  runtimeMocks.runFolderlessEventLoop.mockClear();
  const next = render(undefined, [], recent);
  await next.mount();
  try {
    expect(next.seen.mock.calls[0]).toEqual(["host", view("a")]);
    expect(next.latest.current?.fromMemory).toBe(true);
    expect(next.latest.current?.hasEarlier).toBe(true);
    expect(runtimeMocks.runFolderlessEventLoop).not.toHaveBeenCalled();
    await act(async () => next.latest.current?.refresh({ quiet: true }));
    expect(next.latest.current?.fromMemory).toBe(false);
    expect(runtimeMocks.runFolderlessEventLoop).toHaveBeenCalledTimes(1);
  } finally {
    act(() => next.root.unmount());
  }
});

it("keeps earlier Chat pages on return and joins the newest page onto them", async () => {
  const recent = recentThreadTestSession();
  const first = render(undefined, [], recent);
  runtimeMocks.loadMobileFolderlessTail.mockResolvedValue({ view: view("b"), hasEarlier: true });
  runtimeMocks.loadMobileEarlierFolderlessTurns.mockResolvedValue({
    page: view("a"),
    hasEarlier: false,
  });
  await first.mount();
  await act(async () => first.latest.current?.refresh());
  await act(async () => first.latest.current?.loadEarlier());
  act(() => first.root.unmount());
  const next = render(undefined, [], recent);
  const join = newestWindowJoinedOnto(view("b", "c"), true);
  runtimeMocks.loadMobileFolderlessTail.mockImplementation(
    async (_transport: unknown, _threadId: string, held: Held | (() => Held)) => join(held),
  );
  await next.mount();
  try {
    expect(next.latest.current?.view?.turns).toEqual(view("a", "b").turns);
    await act(async () => next.latest.current?.refresh({ quiet: true }));
    expect(next.latest.current?.view?.turns).toEqual(view("a", "b", "c").turns);
    expect(next.latest.current?.hasEarlier).toBe(false);
  } finally {
    act(() => next.root.unmount());
  }
});
