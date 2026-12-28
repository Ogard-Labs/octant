import { decodeThreadId, decodeProjectId, decodeProviderInstanceId } from "@octant/contracts";
import { decodeThreadPendingRequest, decodeWaitingAsk } from "@octant/contracts/pending-requests";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { decisionsFixture } from "../decisions/decisions.test-fixtures";
import {
  folderlessQuestion,
  codeApproval,
  codeQuestion,
  decisionIds,
  pendingIds,
} from "../palette/pendingRequests.test-fixtures";
import { useWindowThreadAttention } from "./useWindowThreadAttention";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("jumps to a local Browser approval while Code still reports a running turn", () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const ask = decodeWaitingAsk({
    kind: "browser-approval",
    askId: pendingIds.approval,
    mode: "code",
    projectId: pendingIds.project,
    threadId: pendingIds.checkoutThread,
    threadTitle: "Fix the parser",
    requestedAt: "2026-10-06T08:01:00.000Z",
    text: "Open https://example.com?",
  });
  const { decisions } = decisionsFixture({ requests: [], asks: [ask], suggestions: [] });
  const pending = decisions.shared?.read;
  if (pending?.status !== "ready") throw new Error("Expected pending requests");
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    folderlessThreads: [],
    folderThreads: [],
    checkoutThreads: [
      {
        threadId: decodeThreadId(ask.threadId),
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
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.nextWaiting).toMatchObject({ hostId: "office", threadId: ask.threadId });
  rerender({
    ...watching,
    pending: overlap,
    paired,
    currentPaired: { hostId: "office", threadId: ask.threadId, covered: false },
  });
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.nextWaiting).toEqual(local);
  // The paired pane can keep the same local selection behind it.
  rerender({
    ...watching,
    pending: overlap,
    paired: [],
    currentPaired: { hostId: "office", threadId: ask.threadId, covered: false },
  });
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.nextWaiting).toEqual(local);
});

it("restores a deferred local question to the jump when due without a navigation signal", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T12:00:00.000Z"));
  const request = decodeThreadPendingRequest({
    ...folderlessQuestion(),
    deferredUntil: "2026-12-07T12:00:05.000Z",
    deferralKey: "8".repeat(64),
  });
  const { decisions } = decisionsFixture({ requests: [request], suggestions: [] });
  const pending = decisions.shared?.read;
  if (pending?.status !== "ready") throw new Error("Expected pending requests");
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    folderlessThreads: [],
    folderThreads: [],
    checkoutThreads: [],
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

it("keeps a live paired wait reachable while the request read fails and drops it on disconnect", () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const request = codeApproval();
  const row = {
    hostId: "office",
    computer: "Office",
    threadId: request.threadId,
    title: request.threadTitle,
  };
  const input: Parameters<typeof useWindowThreadAttention>[0] = {
    hostBridge: undefined,
    folderlessThreads: [],
    folderThreads: [],
    checkoutThreads: [],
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
  const currentPaired = { hostId: row.hostId, threadId: row.threadId, covered: false };
  rerender({ ...input, currentPaired });
  expect(result.current.waitingCount).toBe(0);
  expect(result.current.nextWaiting).toBeUndefined();
  expect(result.current.pairedWaiting).toEqual([row]);
  rerender({ ...input, currentPaired: { ...currentPaired, covered: true } });
  expect(result.current.waitingCount).toBe(1);
  expect(result.current.nextWaiting).toMatchObject({ hostId: row.hostId, threadId: row.threadId });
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
    folderlessThreads: [],
    folderThreads: [],
    checkoutThreads: [],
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
