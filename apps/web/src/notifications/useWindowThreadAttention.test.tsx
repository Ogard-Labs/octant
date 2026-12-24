import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { decisionsFixture } from "../decisions/decisions.test-fixtures";
import { workChildApproval } from "../palette/pendingRequests.test-fixtures";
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
