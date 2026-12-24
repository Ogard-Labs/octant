import { decodeCodeThreadId, decodeProjectId, decodeProviderInstanceId } from "@octant/contracts";
import { decodeThreadPendingRequest, decodeWaitingAsk } from "@octant/contracts/pending-requests";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { decisionsFixture } from "../decisions/decisions.test-fixtures";
import {
  chatQuestion,
  codeApproval,
  codeQuestion,
  decisionIds,
  pendingIds,
  workChildApproval,
} from "../palette/pendingRequests.test-fixtures";
import { useWindowThreadAttention } from "./useWindowThreadAttention";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("shares the visible thread, pending asks and paired requests between the window and its badge", () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const child = workChildApproval();
  const visible = { mode: "work", threadId: child.threadId } as const;
  const { decisions } = decisionsFixture({ requests: [child], suggestions: [] });
  const pending = decisions.shared?.read;
  if (!pending) throw new Error("Expected pending requests");
  const setAttentionBadge = vi.fn(async () => undefined);
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: { setAttentionBadge },
    chatThreads: [],
    workThreads: [{ ...visible, title: "Work", activity: "attention", awaitingKind: "approval" }],
    codeThreads: [],
    pending,
    loadedSources: ["work"],
    paired: [{ hostId: "other", computer: "Office", request: child, readOnly: false }],
    currentThreadKey: "work:" + visible.threadId,
    visible,
  };
  const { result, rerender } = renderHook(useWindowThreadAttention, { initialProps: input });
  expect(result.current.waitingCount).toBe(1);
  expect(setAttentionBadge).toHaveBeenLastCalledWith(1);
  expect(result.current.attentionSignals).toHaveLength(1);
  expect(result.current.nextWaiting).toBeUndefined();
  // A page covering the pane leaves its keyboard position in place.
  rerender({ ...input, visible: undefined });
  expect(result.current.nextWaiting?.threadId).toBe(child.threadId);
  expect(result.current.waitingCount).toBe(2);
  expect(setAttentionBadge).toHaveBeenLastCalledWith(2);
  rerender({ ...input, visible: undefined, paired: [] });
  expect(result.current.waitingCount).toBe(1);
  expect(setAttentionBadge).toHaveBeenLastCalledWith(1);
});

it("jumps to a local Browser approval while Code still reports a running turn", () => {
  const ask = decodeWaitingAsk({
    kind: "browser-approval",
    askId: pendingIds.approval,
    mode: "code",
    projectId: pendingIds.project,
    threadId: pendingIds.codeThread,
    threadTitle: "Fix the parser",
    requestedAt: "2026-10-06T08:01:00.000Z",
    text: "Open https://example.com?",
  });
  const { decisions } = decisionsFixture({ requests: [], asks: [ask], suggestions: [] });
  const pending = decisions.shared?.read;
  if (pending?.status !== "ready") throw new Error("Expected pending requests");
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    chatThreads: [],
    workThreads: [],
    codeThreads: [
      {
        threadId: decodeCodeThreadId(ask.threadId),
        title: ask.threadTitle,
        projectId: decodeProjectId(pendingIds.project),
        executionPolicy: "approval-gated",
        lifecycle: "active",
        providerInstanceId: decodeProviderInstanceId(decisionIds.provider),
        executing: true,
      },
    ],
    pending,
    loadedSources: ["code"],
    paired: [],
    currentThreadKey: undefined,
    visible: undefined,
  };
  const { result, rerender } = renderHook(useWindowThreadAttention, { initialProps: input });
  const local = {
    source: "code",
    threadId: ask.threadId,
    title: ask.threadTitle,
    projectId: ask.projectId,
    reason: "approval-required",
  };
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.attentionSignals).toEqual([]);
  expect(result.current.nextWaiting).toEqual(local);

  const visible = { mode: ask.mode, threadId: ask.threadId };
  const watching = { ...input, currentThreadKey: "code:" + ask.threadId, visible };
  rerender(watching);
  expect(result.current.waitingCount).toBe(0);
  expect(result.current.nextWaiting).toBeUndefined();

  const paired = [{ hostId: "office", computer: "Office", request: ask, readOnly: false }];
  const approval = decodeThreadPendingRequest({
    ...codeApproval(),
    browserOrigin: "https://example.com",
  });
  const overlap = { ...pending, asks: [], requests: [codeQuestion(), approval] };
  rerender({ ...input, pending: overlap, paired });
  expect(result.current.waitingCount).toBe(2);
  expect(result.current.nextWaiting).toEqual(local);
  rerender({ ...watching, pending: overlap, paired });
  expect(result.current.nextWaiting).toMatchObject({ hostId: "office", threadId: ask.threadId });
  rerender({
    ...input,
    pending: overlap,
    paired,
    currentPaired: { hostId: "office", threadId: ask.threadId, covered: false },
  });
  expect(result.current.nextWaiting).toEqual(local);
});

it("restores a deferred local question to the jump when due without a navigation signal", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T12:00:00.000Z"));
  const request = decodeThreadPendingRequest({
    ...chatQuestion(),
    deferredUntil: "2026-12-07T12:00:05.000Z",
    deferralKey: "8".repeat(64),
  });
  const { decisions } = decisionsFixture({ requests: [request], suggestions: [] });
  const pending = decisions.shared?.read;
  if (pending?.status !== "ready") throw new Error("Expected pending requests");
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    chatThreads: [],
    workThreads: [],
    codeThreads: [],
    pending,
    loadedSources: ["chat"],
    paired: [],
    currentThreadKey: undefined,
    visible: undefined,
  };
  const { result, rerender } = renderHook(useWindowThreadAttention, { initialProps: input });
  expect(result.current.waitingCount).toBe(0);
  expect(result.current.nextWaiting).toBeUndefined();
  act(() => {
    vi.advanceTimersByTime(5_010);
  });
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.nextWaiting).toEqual({
    source: "chat",
    threadId: request.threadId,
    title: request.threadTitle,
    reason: "question-asked",
  });
  rerender({ ...input, pending: { ...pending, unavailable: true } });
  expect(result.current.nextWaiting).toBeUndefined();
});

it("jumps to the paired approval counted by the badge without announcing it as local", () => {
  const request = codeApproval();
  const { threadId } = request;
  const paired = { hostId: "office", computer: "Office", request, readOnly: false };
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    chatThreads: [],
    workThreads: [],
    codeThreads: [],
    pending: { status: "loading" },
    loadedSources: ["code"],
    paired: [
      paired,
      { ...paired, request: codeQuestion() },
      { ...paired, hostId: "read", readOnly: true },
    ],
    currentThreadKey: undefined,
    visible: undefined,
  };
  const { result, rerender } = renderHook(useWindowThreadAttention, { initialProps: input });
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.attentionSignals).toEqual([]);
  expect(result.current.nextWaiting).toMatchObject({
    hostId: "office",
    threadId,
    reason: "approval-required",
  });
  const currentPaired = { hostId: "office", threadId, covered: false };
  rerender({ ...input, currentPaired });
  expect(result.current.nextWaiting).toBeUndefined();
  rerender({ ...input, currentPaired: { ...currentPaired, covered: true } });
  expect(result.current.nextWaiting).toMatchObject({ hostId: "office", threadId });
  rerender({ ...input, currentPaired, paired: [paired, { ...paired, hostId: "home" }] });
  expect(result.current.nextWaiting).toMatchObject({ hostId: "home", threadId });
  expect(result.current.waitingCount).toBe(2);
});

it("wakes a deferred paired question for the badge and jump together", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T12:00:00.000Z"));
  const request = decodeThreadPendingRequest({
    ...codeQuestion(),
    deferredUntil: "2026-12-07T12:00:05.000Z",
    deferralKey: "8".repeat(64),
  });
  const { result } = renderHook(() =>
    useWindowThreadAttention({
      hostBridge: undefined,
      chatThreads: [],
      workThreads: [],
      codeThreads: [],
      pending: { status: "loading" },
      loadedSources: [],
      paired: [{ hostId: "office", computer: "Office", request, readOnly: false }],
      currentThreadKey: undefined,
      visible: undefined,
    }),
  );
  expect(result.current.waitingCount).toBe(0);
  expect(result.current.nextWaiting).toBeUndefined();
  act(() => {
    vi.advanceTimersByTime(5_010);
  });
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.nextWaiting).toMatchObject({ hostId: "office", reason: "question-asked" });
});

it("wakes failed and unread rows on the clock without any new navigation data", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T12:00:00.000Z"));
  const snooze = { at: "2026-12-07T11:30:00.000Z", until: "2026-12-07T12:00:05.000Z" };
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    chatThreads: [
      { threadId: "unread", title: "Reply", unread: true, snooze },
      { threadId: "failed", title: "Failed", latestTurnFailed: true, snooze },
    ],
    workThreads: [],
    codeThreads: [],
    pending: { status: "loading" },
    loadedSources: ["chat"],
    paired: [],
    currentThreadKey: undefined,
    visible: undefined,
  };
  const { result } = renderHook(useWindowThreadAttention, { initialProps: input });
  expect(result.current.attentionSignals).toEqual([]);
  expect(result.current.nextWaiting).toBeUndefined();
  act(() => {
    vi.advanceTimersByTime(5_010);
  });
  expect(result.current.attentionSignals.map((signal) => signal.threadId)).toEqual(["unread"]);
  expect(result.current.nextWaiting?.threadId).toBe("failed");
  expect(result.current.waitingCount).toBe(0);
});

it("keeps a live paired wait reachable while the request read fails and drops it on disconnect", () => {
  const request = codeApproval();
  const row = {
    hostId: "office",
    computer: "Office",
    threadId: request.threadId,
    title: request.threadTitle,
  };
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    chatThreads: [],
    workThreads: [],
    codeThreads: [],
    pending: { status: "loading" },
    loadedSources: [],
    paired: [{ hostId: row.hostId, computer: row.computer, request, readOnly: true }],
    pairedWaitsWithoutDetails: [row],
    currentThreadKey: undefined,
    visible: undefined,
  };
  const { result, rerender } = renderHook(useWindowThreadAttention, { initialProps: input });
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.pairedWaiting).toEqual([row]);
  expect(result.current.nextWaiting).toMatchObject({
    hostId: row.hostId,
    threadId: row.threadId,
    reason: "needs-input",
  });
  expect(result.current.attentionSignals).toEqual([]);
  rerender({ ...input, pairedWaitsWithoutDetails: [] });
  expect(result.current.waitingCount).toBe(0);
  expect(result.current.nextWaiting).toBeUndefined();
  rerender({
    ...input,
    paired: [{ hostId: row.hostId, computer: row.computer, request, readOnly: false }],
  });
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.pairedWaiting).toEqual([]);
  expect(result.current.nextWaiting?.reason).toBe("approval-required");
});

it("does not wake a deferred question when only the paired thread list answers", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T12:00:00.000Z"));
  const request = decodeThreadPendingRequest({
    ...codeQuestion(),
    deferredUntil: "2026-12-07T12:00:05.000Z",
    deferralKey: "8".repeat(64),
  });
  const row = {
    hostId: "office",
    computer: "Office",
    threadId: request.threadId,
    title: request.threadTitle,
  };
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    chatThreads: [],
    workThreads: [],
    codeThreads: [],
    pending: { status: "loading" },
    loadedSources: [],
    paired: [{ hostId: row.hostId, computer: row.computer, request, readOnly: true }],
    pairedWaitsWithoutDetails: [row],
    currentThreadKey: undefined,
    visible: undefined,
  };
  const { result, rerender } = renderHook(useWindowThreadAttention, { initialProps: input });
  expect(result.current.waitingCount).toBe(0);
  expect(result.current.nextWaiting).toBeUndefined();
  // A newer approval on the same thread has priority over the old question.
  const approval = { ...row, awaitingKind: "approval" as const };
  rerender({ ...input, pairedWaitsWithoutDetails: [approval, approval] });
  expect(result.current.pairedWaiting).toEqual([approval]);
  expect(result.current.nextWaiting?.reason).toBe("approval-required");
  rerender(input);
  expect(result.current.waitingCount).toBe(0);
  act(() => {
    vi.advanceTimersByTime(5010);
  });
  expect(result.current.pairedWaiting).toEqual([row]);
  expect(result.current.waitingCount).toBe(1);
});
