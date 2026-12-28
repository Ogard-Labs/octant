import { decodeThreadPendingRequest, decodeWaitingAsk } from "@octant/contracts/pending-requests";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { decisionsFixture } from "../decisions/decisions.test-fixtures";
import {
  codeApproval,
  codeDecision,
  codeQuestion,
  workApproval,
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
    folderlessThreads: [],
    folderThreads: [{ ...visible, title: "Work", activity: "attention", awaitingKind: "approval" }],
    checkoutThreads: [],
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

it("jumps to the paired approval counted by the badge without announcing it as local", () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const setAttentionBadge = vi.fn(async () => undefined);
  const notifyAttention = vi.fn(async () => undefined);
  const request = codeApproval();
  const { threadId } = request;
  const paired = { hostId: "office", computer: "Office", request, readOnly: false };
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: { setAttentionBadge, notifyAttention },
    folderlessThreads: [],
    folderThreads: [],
    checkoutThreads: [],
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
  expect(result.current.waitingCount).toBe(0);
  expect(setAttentionBadge).toHaveBeenLastCalledWith(0);
  act(() => {
    focus.mockReturnValue(false);
    window.dispatchEvent(new Event("blur"));
  });
  expect(result.current.waitingCount).toBe(1);
  expect(setAttentionBadge).toHaveBeenLastCalledWith(1);
  act(() => {
    focus.mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
  });
  expect(result.current.waitingCount).toBe(0);
  expect(setAttentionBadge).toHaveBeenLastCalledWith(0);
  rerender({ ...input, currentPaired: { ...currentPaired, covered: true } });
  expect(result.current.waitingCount).toBe(1);
  expect(setAttentionBadge).toHaveBeenLastCalledWith(1);
  expect(result.current.nextWaiting).toMatchObject({ hostId: "office", threadId });
  rerender({ ...input, currentPaired, paired: [paired, { ...paired, hostId: "home" }] });
  expect(result.current.nextWaiting).toMatchObject({ hostId: "home", threadId });
  expect(result.current.waitingCount).toBe(1);
  rerender({ ...input, currentPaired, paired: [paired, { ...paired, request: codeDecision() }] });
  expect(result.current.nextWaiting).toBeUndefined();
  expect(result.current.waitingCount).toBe(1);
  expect(notifyAttention).not.toHaveBeenCalled();
});

it("cycles oldest first across computers within a reason using the oldest due request", () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const local = workApproval();
  const approval = codeApproval();
  const paired = { hostId: "office", computer: "Office", readOnly: false };
  const at = (requestedAt: string) => decodeThreadPendingRequest({ ...approval, requestedAt });
  const { decisions } = decisionsFixture({
    requests: [
      decodeThreadPendingRequest({ ...local, requestedAt: "2026-10-06T08:06:00.000Z" }),
      local,
    ],
    suggestions: [],
  });
  const pending = decisions.shared?.read;
  if (!pending) throw new Error("Expected pending requests");
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    folderlessThreads: [],
    folderThreads: [
      {
        threadId: local.threadId,
        title: "Work",
        activity: "attention",
        awaitingKind: "approval",
        updatedAt: "2026-10-06T08:20:00.000Z",
      },
    ],
    checkoutThreads: [],
    pending,
    loadedSources: ["work"],
    paired: [
      { ...paired, request: approval },
      { ...paired, hostId: "home", request: at("2026-10-06T07:59:00.000Z") },
      { ...paired, hostId: "read", readOnly: true, request: at("2026-10-06T07:58:00.000Z") },
      {
        ...paired,
        request: decodeThreadPendingRequest({
          ...codeQuestion(),
          requestedAt: "2026-10-06T07:57:00.000Z",
        }),
      },
    ],
    currentThreadKey: undefined,
    visible: undefined,
  };
  const { result, rerender } = renderHook(useWindowThreadAttention, { initialProps: input });
  expect(result.current.nextWaiting).toMatchObject({ hostId: "home" });
  const currentPaired = { hostId: "home", threadId: approval.threadId, covered: false };
  rerender({ ...input, currentPaired });
  expect(result.current.nextWaiting).toMatchObject({ threadId: local.threadId });
  rerender({ ...input, currentThreadKey: "work:" + local.threadId });
  expect(result.current.nextWaiting).toMatchObject({
    hostId: "office",
    reason: "approval-required",
  });
  rerender({ ...input, currentPaired: { ...currentPaired, hostId: "office" } });
  expect(result.current.nextWaiting).toMatchObject({ hostId: "home" });
  expect(result.current.waitingCount).toBe(2);
  const toolAsk = (requestedAt: string) =>
    decodeWaitingAsk({
      kind: "tool-approval",
      mode: "code",
      askId: "33333333-3333-4333-8333-333333333333",
      threadId: approval.threadId,
      threadTitle: "Tool",
      text: "Run the formatter?",
      requestedAt,
    });
  rerender({ ...input, paired: [{ ...paired, request: toolAsk("2026-10-06T07:55:00.000Z") }] });
  expect(result.current.nextWaiting).toMatchObject({
    hostId: "office",
    reason: "approval-required",
  });
  rerender({ ...input, paired: [{ ...paired, request: toolAsk(local.requestedAt) }] });
  expect(result.current.nextWaiting?.threadId).toBe(local.threadId);
});

it("uses activity time for navigation-only rows and keeps unknown times last", () => {
  const row = { title: "Failed", latestTurnFailed: true as const };
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    folderlessThreads: [
      { ...row, threadId: "unknown" },
      { ...row, threadId: "newer", updatedAt: "2026-10-06T08:10:00.000Z" },
      { ...row, threadId: "older", updatedAt: "2026-10-06T08:02:00.000Z" },
      { title: "Reply", threadId: "finished", unread: true, updatedAt: "2026-10-06T08:00:00.000Z" },
    ],
    folderThreads: [],
    checkoutThreads: [],
    pending: { status: "loading" },
    loadedSources: ["chat"],
    paired: [],
    currentThreadKey: undefined,
    visible: undefined,
  };
  const { result, rerender } = renderHook(useWindowThreadAttention, { initialProps: input });
  expect(result.current.nextWaiting?.threadId).toBe("older");
  rerender({ ...input, currentThreadKey: "chat:older" });
  expect(result.current.nextWaiting?.threadId).toBe("newer");
  rerender({ ...input, currentThreadKey: "chat:newer" });
  expect(result.current.nextWaiting?.threadId).toBe("unknown");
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
      folderlessThreads: [],
      folderThreads: [],
      checkoutThreads: [],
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
    folderlessThreads: [
      { threadId: "unread", title: "Reply", unread: true, snooze },
      { threadId: "failed", title: "Failed", latestTurnFailed: true, snooze },
    ],
    folderThreads: [],
    checkoutThreads: [],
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
