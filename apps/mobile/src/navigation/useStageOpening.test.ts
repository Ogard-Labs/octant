// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileInboxRow } from "@octant/client-runtime";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readingKey } from "../inbox/thread/readingPositions";
import { STAGE_OPENING_WAIT_MS, useStageOpening } from "./useStageOpening";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const context = vi.hoisted(() => ({
  threads: undefined as unknown,
  session: undefined as unknown,
}));
vi.mock("../inbox/MobileThreadsContext", () => ({ useMobileThreads: () => context.threads }));
vi.mock("../session/MobileSessionContext", () => ({ useMobileSession: () => context.session }));
vi.mock("../inbox/useThreadViews", async () => ({
  ThreadViewsContext: (await import("react")).createContext(undefined),
}));

const studio = { hostId: "studio", hostKeyFingerprint: "f1", keyId: "k1" };
const laptop = { hostId: "laptop", hostKeyFingerprint: "f2", keyId: "k2" };
const transports = [{ hostId: "studio" }, { hostId: "laptop" }] as const;
const row = (threadId: string, over: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: "studio",
  mode: "code",
  threadId,
  title: threadId,
  status: "active",
  freshness: "",
  ...over,
});
const asking = { live: "needs-input", waitingAsk: { label: "Approval" } } as const;

let root: Root;
let rows: ReadonlyArray<MobileInboxRow>;
let answered: ReadonlyArray<(typeof transports)[number]>;
let recent: ReadonlyArray<string>;
let health: ReadonlyArray<{ readonly hostId: string; readonly kind: string }>;
const opened = vi.fn<(what: string) => void>();

function Stage(props: { readonly open: boolean }) {
  useStageOpening({
    open: props.open,
    onThread: (thread) => opened(thread.threadId),
    onOverview: () => opened("overview"),
  });
  return null;
}
async function render(open = true): Promise<void> {
  context.threads = {
    rows,
    currentLists: new Map(answered.map((transport) => [transport, 1])),
    failures: [],
    keptListRead: true,
    readingPositions: { restoring: () => undefined, recent: () => recent },
  };
  context.session = { hosts: [studio, laptop], hostsLoaded: true, health, transports };
  await act(async () => root.render(createElement(Stage, { open })));
}

beforeEach(() => {
  vi.useFakeTimers();
  opened.mockReset();
  root = createRoot(document.createElement("div"));
  rows = [];
  answered = transports;
  recent = [];
  health = transports.map(({ hostId }) => ({ hostId, kind: "ready" }));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("opens the thread that waits before the one last open", async () => {
  rows = [row("last"), row("asks", asking)];
  recent = [readingKey(studio, row("last"))];
  await render();
  expect(opened.mock.calls).toEqual([["asks"]]);
});

it("opens the thread last open when none waits, and never a finished one for being unread", async () => {
  rows = [row("finished", { unread: true, completedAt: "2026-12-27T10:00:00.000Z" }), row("last")];
  recent = [readingKey(studio, row("gone")), readingKey(studio, row("last"))];
  await render();
  expect(opened.mock.calls).toEqual([["last"]]);
});

it("shows the overview when nothing waits and nothing was open", async () => {
  rows = [row("finished", { unread: true })];
  await render();
  expect(opened.mock.calls).toEqual([["overview"]]);
});

it("waits for a computer to answer, and not for a request kept from before", async () => {
  rows = [row("kept", asking), row("last")];
  recent = [readingKey(studio, row("last"))];
  answered = [];
  await render();
  expect(opened).not.toHaveBeenCalled();
  answered = [transports[1]];
  rows = [row("kept", asking), row("last"), row("asks", { ...asking, hostId: "laptop" })];
  await render();
  expect(opened.mock.calls).toEqual([["asks"]]);
});

it("does not hold the stage for a slow computer, nor wait at all for one out of reach", async () => {
  rows = [row("last")];
  recent = [readingKey(studio, row("last"))];
  answered = [transports[0]];
  await render();
  await act(async () => vi.advanceTimersByTime(STAGE_OPENING_WAIT_MS - 1));
  expect(opened).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTime(1));
  expect(opened.mock.calls).toEqual([["last"]]);
  await render(false);
  opened.mockReset();
  health = [
    { hostId: "studio", kind: "ready" },
    { hostId: "laptop", kind: "unavailable" },
  ];
  await render();
  expect(opened.mock.calls).toEqual([["last"]]);
});

it("decides nothing over a stage that already has something", async () => {
  rows = [row("asks", asking)];
  await render(false);
  await act(async () => vi.advanceTimersByTime(STAGE_OPENING_WAIT_MS));
  expect(opened).not.toHaveBeenCalled();
});
