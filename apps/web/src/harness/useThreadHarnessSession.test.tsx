import type { NativeHarnessSessionView } from "@octant/contracts";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useThreadHarnessSession } from "./useThreadHarnessSession";

const ANSWER_MS = 2_000;

/** A host that answers after two seconds with the session as it was when asked. */
function slowHost() {
  let asked = 0;
  const session = vi.fn(async () => {
    const view = { asked: (asked += 1) } as unknown as NativeHarnessSessionView;
    await new Promise((answered) => setTimeout(answered, ANSWER_MS));
    return view;
  });
  return { client: { session }, session };
}

interface Reading {
  readonly readAgainOn: string;
  readonly threadId?: string;
}

function readerOf(client: Parameters<typeof useThreadHarnessSession>[0]["client"]) {
  const initialProps: Reading = { readAgainOn: "running" };
  return renderHook(
    ({ readAgainOn, threadId = "thread-1" }: Reading) =>
      useThreadHarnessSession({
        client,
        threadId,
        readAgainOn,
        refreshEvery: () => 1_500,
        shown: true,
      }),
    { initialProps },
  );
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("reading a thread's session from a host that answers slowly", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps the answer that a change overtook, and reads once more right after it", async () => {
    const { client, session } = slowHost();
    const { result, rerender } = readerOf(client);
    await pass(1_600);
    rerender({ readAgainOn: "waiting" });
    expect(session).toHaveBeenCalledTimes(1);

    await pass(400);
    expect(result.current.view).toEqual({ asked: 1 });
    expect(session).toHaveBeenCalledTimes(2);
    await pass(ANSWER_MS);
    expect(result.current.view).toEqual({ asked: 2 });
  });

  it("goes on showing answers while changes come faster than the host gives them", async () => {
    const { client } = slowHost();
    const { result, rerender } = readerOf(client);
    for (let change = 0; change < 40; change += 1) {
      rerender({ readAgainOn: String(change) });
      await pass(500);
    }
    expect(result.current.view).toEqual({ asked: 10 });
  });

  it("reads the next thread at once, and lets go of the answer for the last one", async () => {
    const { client, session } = slowHost();
    const { result, rerender } = readerOf(client);
    await pass(1_600);
    rerender({ readAgainOn: "running", threadId: "thread-2" });
    expect(session).toHaveBeenLastCalledWith("thread-2");
    await pass(400);
    expect(result.current.view).toBeUndefined();
    await pass(1_600);
    expect(result.current.view).toEqual({ asked: 2 });
  });
});
