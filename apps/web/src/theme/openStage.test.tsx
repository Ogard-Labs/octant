import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { openStage, useOpenStage, useStageIsOpen } from "./openStage";

describe("the open stage", () => {
  it("stays open until the last that opened it has gone", () => {
    const { result } = renderHook(useStageIsOpen);
    expect(result.current).toBe(false);
    const shut: Array<() => void> = [];
    act(() => {
      shut.push(openStage(), openStage());
    });
    expect(result.current).toBe(true);
    act(() => shut[0]?.());
    expect(result.current).toBe(true);
    act(() => shut[1]?.());
    expect(result.current).toBe(false);
  });

  it("is open for as long as a view says it is shown", () => {
    const seen = renderHook(useStageIsOpen);
    const view = renderHook(({ shown }) => useOpenStage(shown), { initialProps: { shown: false } });
    expect(seen.result.current).toBe(false);
    view.rerender({ shown: true });
    expect(seen.result.current).toBe(true);
    view.unmount();
    expect(seen.result.current).toBe(false);
  });
});
