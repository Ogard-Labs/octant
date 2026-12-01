import type { NavigatorOpenRequest } from "@octant/contracts";
import { renderHook, waitFor } from "@testing-library/react";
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

    const { result } = renderHook(() => useNavigatorAsks(client, show));

    await waitFor(() => expect(result.current).toBe(2));
    await waitFor(() => expect(show).toHaveBeenCalledWith(thread));
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("counts nothing and shows nothing in a window with no Navigator", () => {
    const show = vi.fn();
    const { result } = renderHook(() => useNavigatorAsks(undefined, show));

    expect(result.current).toBe(0);
    expect(show).not.toHaveBeenCalled();
  });
});
