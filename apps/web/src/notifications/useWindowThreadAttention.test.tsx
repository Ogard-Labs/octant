import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { decisionsFixture } from "../decisions/decisions.test-fixtures";
import { workChildApproval } from "../palette/pendingRequests.test-fixtures";
import { useWindowThreadAttention } from "./useWindowThreadAttention";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
  // A page covering the pane leaves its keyboard position in place.
  rerender({ ...input, visible: undefined });
  expect(result.current.waitingCount).toBe(2);
  expect(setAttentionBadge).toHaveBeenLastCalledWith(2);
  rerender({ ...input, visible: undefined, paired: [] });
  expect(result.current.waitingCount).toBe(1);
  expect(setAttentionBadge).toHaveBeenLastCalledWith(1);
});
