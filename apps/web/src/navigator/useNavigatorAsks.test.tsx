import type { NavigatorOpenRequest } from "@octant/contracts";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useNavigatorAsks } from "./useNavigatorAsks";

const thread: NavigatorOpenRequest = {
  kind: "open-thread",
  requestId: "cc000000-0000-4000-8000-000000000031",
  mode: "code",
  threadId: "cc000000-0000-4000-8000-000000000002",
};

describe("what Navigator wants of the window", () => {
  it("counts the asks waiting on the person and shows each thing Navigator asked to open once", async () => {
    const opens: NavigatorOpenRequest[][] = [[thread]];
    const client = {
      listProposals: vi.fn(async () => [{}, {}] as never),
      takeOpens: vi.fn(async () => opens.shift() ?? []),
    };
    const show = vi.fn();

    const { result } = renderHook(() => useNavigatorAsks(client, show, 0));

    await waitFor(() => expect(result.current).toBe(2));
    await waitFor(() => expect(show).toHaveBeenCalledWith(thread));
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("follows host notices with only a recovery read while idle", async ({ onTestFinished }) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const client = {
      listProposals: vi.fn(async () => []),
      takeOpens: vi.fn(async (): Promise<NavigatorOpenRequest[]> => []),
    };
    const show = vi.fn();
    const { rerender } = renderHook(
      (revision: number) => useNavigatorAsks(client, show, revision),
      {
        initialProps: 0,
      },
    );
    await act(() => vi.advanceTimersByTimeAsync(29_999));
    expect(client.listProposals).toHaveBeenCalledOnce();
    expect(client.takeOpens).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(client.listProposals).toHaveBeenCalledTimes(2);
    client.takeOpens.mockResolvedValueOnce([thread]);
    rerender(1);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(client.takeOpens).toHaveBeenCalledTimes(3);
    expect(show).toHaveBeenCalledExactlyOnceWith(thread);
  });

  it("counts nothing and shows nothing in a window with no Navigator", () => {
    const show = vi.fn();
    const { result } = renderHook(() => useNavigatorAsks(undefined, show, 0));

    expect(result.current).toBe(0);
    expect(show).not.toHaveBeenCalled();
  });
});
