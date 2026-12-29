import type { CheckoutThreadClient } from "@octant/client-runtime";
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectHookResultsPanel } from "./ProjectHookResultsPanel";

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  vi.useRealTimers();
  setVisibility("visible");
});

describe("ProjectHookResultsPanel", () => {
  it("suspends hook-result polling while hidden and catches up once when visible again", async () => {
    vi.useFakeTimers();
    const readProjectHooks = vi.fn<NonNullable<CheckoutThreadClient["readProjectHooks"]>>(
      async () => ({
        runs: [],
        manualHooks: [],
      }),
    );
    const client = {
      readProjectHooks,
      runProjectHook: vi.fn(),
    };
    const { unmount } = render(
      <ProjectHookResultsPanel
        client={client}
        mode="code"
        readOnly={false}
        threadId="10000000-0000-4000-8000-000000000001"
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(readProjectHooks).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    act(() => setVisibility("hidden"));
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(readProjectHooks).toHaveBeenCalledTimes(1);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    setTimeoutSpy.mockRestore();

    await act(async () => {
      setVisibility("visible");
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(readProjectHooks).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
