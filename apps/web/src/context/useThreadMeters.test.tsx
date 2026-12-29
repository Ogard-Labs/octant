import { ContextClientFailure, type ContextClient } from "@octant/client-runtime/context-client";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import { decodeContextSubjectRef } from "@octant/contracts/context";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compactionStateFixture, contextFixture } from "./contextFixtures";
import { useThreadMeters } from "./useThreadMeters";

function clients() {
  const inspect = vi.fn<ContextClient["inspect"]>(async () => contextFixture());
  const readCompaction = vi.fn<ContextClient["readCompaction"]>(async (subject) =>
    compactionStateFixture(subject),
  );
  const contextClient: ContextClient = {
    inspect,
    readCompaction,
    execute: vi.fn(),
    externalContentAvailable: false,
    readExternalContent: vi.fn(),
    clearExternalContent: vi.fn(),
  };
  const query = vi.fn<UsageClient["query"]>().mockRejectedValue(new Error("No usage"));
  return {
    contextClient,
    usageClient: { query },
    expectReads: (count: number) => {
      expect(inspect).toHaveBeenCalledTimes(count);
      expect(readCompaction).toHaveBeenCalledTimes(count);
      expect(query).toHaveBeenCalledTimes(count);
    },
  };
}

const tick = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the active thread's composer meters", () => {
  it("skips a covered or hidden thread and reads once when both are visible", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const { contextClient, usageClient, expectReads } = clients();
    const subject = decodeContextSubjectRef({
      aggregateType: "thread.text",
      aggregateId: contextFixture().subject.aggregateId,
    });
    const { rerender, result } = renderHook(
      ({ covered, revision }) =>
        useThreadMeters({
          contextClient,
          usageClient,
          subject,
          covered,
          navigationRevision: revision,
          codeSequence: undefined,
        }),
      { initialProps: { covered: true, revision: 1 } },
    );
    rerender({ covered: true, revision: 2 });
    await tick(1_000);
    expectReads(0);
    expect(result.current.receiptClient).toBeUndefined();
    rerender({ covered: false, revision: 2 });
    await tick();
    expectReads(1);
    expect(result.current.receiptClient).toBe(contextClient);

    act(() => {
      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    rerender({ covered: false, revision: 3 });
    expect(result.current.receiptClient).toBeUndefined();
    rerender({ covered: true, revision: 4 });
    act(() => {
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await tick(1_000);
    expectReads(1);
    rerender({ covered: false, revision: 5 });
    await tick();
    expectReads(2);
    expect(contextClient.inspect).toHaveBeenLastCalledWith(
      { subject, afterSequence: contextFixture().sequence },
      expect.any(AbortSignal),
    );
    await tick(1_000);
    expectReads(2);
  });

  it("keeps a visible split pane's receipts available beside a focused draft", () => {
    const { contextClient, usageClient, expectReads } = clients();
    const { result } = renderHook(() =>
      useThreadMeters({
        contextClient,
        usageClient,
        subject: undefined,
        covered: false,
        navigationRevision: 1,
        codeSequence: undefined,
      }),
    );
    expect(result.current.receiptClient).toBe(contextClient);
    expectReads(0);
  });

  it("cancels context retries and pending usage reads but keeps Code sequence changes separate", async () => {
    vi.useFakeTimers();
    const { contextClient, usageClient, expectReads } = clients();
    const subject = decodeContextSubjectRef({
      aggregateType: "thread.checkout",
      aggregateId: contextFixture().subject.aggregateId,
    });
    const { rerender } = renderHook(
      ({ covered, navigationRevision, codeSequence }) =>
        useThreadMeters({
          contextClient,
          usageClient,
          subject,
          covered,
          navigationRevision,
          codeSequence,
        }),
      { initialProps: { covered: false, navigationRevision: 1, codeSequence: 1 } },
    );
    await tick();
    expectReads(1);
    rerender({ covered: false, navigationRevision: 2, codeSequence: 1 });
    await tick();
    expect(contextClient.inspect).toHaveBeenCalledTimes(1);
    expect(contextClient.readCompaction).toHaveBeenCalledTimes(2);
    vi.mocked(contextClient.inspect).mockRejectedValueOnce(
      new ContextClientFailure("unavailable", "Down"),
    );
    rerender({ covered: false, navigationRevision: 2, codeSequence: 2 });
    await tick();
    rerender({ covered: true, navigationRevision: 2, codeSequence: 2 });
    await tick(2_000);
    expect(contextClient.inspect).toHaveBeenCalledTimes(2);
    expect(usageClient.query).toHaveBeenCalledTimes(1);
    rerender({ covered: false, navigationRevision: 2, codeSequence: 2 });
    await tick();
    expect(contextClient.inspect).toHaveBeenCalledTimes(3);
    expect(usageClient.query).toHaveBeenCalledTimes(2);
  });
});
